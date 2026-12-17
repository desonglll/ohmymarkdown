import { describe, expect, it } from 'bun:test';
import {
  buildWhiteboardMarkdown,
  formatWhiteboardUri,
  parseWhiteboardUri,
  spliceBlockAtCursor,
  WHITEBOARD_DEFAULT_HEIGHT,
  WHITEBOARD_MAX_HEIGHT,
  WHITEBOARD_MIN_HEIGHT,
} from '../whiteboardEmbed';
import { findStandaloneWhiteboardBlocks } from '../InlineWhiteboardWidget';
import { filterSlashCommands } from '@/editor/slashCommand/slashCommands';

describe('whiteboardEmbed utilities', () => {
  it('parses valid whiteboard:<id> URIs with and without height query', () => {
    expect(parseWhiteboardUri('whiteboard:wb_abc123')).toEqual({
      boardId: 'wb_abc123',
      height: WHITEBOARD_DEFAULT_HEIGHT,
      hasCustomHeight: false,
    });

    expect(parseWhiteboardUri('whiteboard:wb_abc123?h=420')).toEqual({
      boardId: 'wb_abc123',
      height: 420,
      hasCustomHeight: true,
    });

    expect(parseWhiteboardUri('whiteboard:wb_abc123?h=50')).toEqual({
      boardId: 'wb_abc123',
      height: WHITEBOARD_MIN_HEIGHT,
      hasCustomHeight: true,
    });

    expect(parseWhiteboardUri('whiteboard:wb_abc123?h=9999')).toEqual({
      boardId: 'wb_abc123',
      height: WHITEBOARD_MAX_HEIGHT,
      hasCustomHeight: true,
    });
  });

  it('rejects non-whiteboard URLs and malformed board IDs', () => {
    expect(parseWhiteboardUri('https://example.com/a.png')).toBeNull();
    expect(parseWhiteboardUri('whiteboard:../evil')).toBeNull();
    expect(parseWhiteboardUri('whiteboard:a')).toBeNull();
  });

  it('formats canonical whiteboard markdown cleanly', () => {
    expect(formatWhiteboardUri('wb_12345')).toBe('whiteboard:wb_12345');
    expect(formatWhiteboardUri('wb_12345', WHITEBOARD_DEFAULT_HEIGHT)).toBe(
      'whiteboard:wb_12345'
    );
    expect(formatWhiteboardUri('wb_12345', 360)).toBe('whiteboard:wb_12345?h=360');
    expect(buildWhiteboardMarkdown('系统[架构]图', 'wb_12345', 360)).toBe(
      '![系统架构图](whiteboard:wb_12345?h=360)'
    );
  });

  it('splices block markdown at exact cursor position (never appended blindly to end)', () => {
    const doc = '# Title\n\nFirst paragraph.\n\nSecond paragraph.';
    const insertAt = doc.indexOf('\n\nSecond');
    const block = '![架构图](whiteboard:wb_test01)';
    const { nextContent, cursorPos } = spliceBlockAtCursor(doc, insertAt, insertAt, block);

    expect(nextContent).toBe(
      '# Title\n\nFirst paragraph.\n\n![架构图](whiteboard:wb_test01)\n\nSecond paragraph.'
    );
    // Caret lands immediately after the inserted block line
    expect(nextContent.slice(cursorPos).startsWith('\nSecond paragraph.')).toBe(true);
  });

  it('splices cleanly on an empty line inside the document', () => {
    const doc = 'Line 1\n\nLine 2';
    const insertAt = 'Line 1\n'.length;
    const block = '![白板](whiteboard:wb_test02)';
    const { nextContent } = spliceBlockAtCursor(doc, insertAt, insertAt, block);
    expect(nextContent).toBe('Line 1\n![白板](whiteboard:wb_test02)\n\nLine 2');
  });

  it('matches /白板, /whiteboard, and /excalidraw in slash command menu', () => {
    expect(filterSlashCommands('白板')[0]?.id).toBe('whiteboard');
    expect(filterSlashCommands('excalidraw')[0]?.id).toBe('whiteboard');
    expect(filterSlashCommands('whiteboard')[0]?.id).toBe('whiteboard');
    expect(filterSlashCommands('baiban')[0]?.id).toBe('whiteboard');
  });

  it('finds standalone whiteboard blocks while ignoring protected lines inside code blocks', () => {
    const md = [
      '# Notes',
      '![系统图](whiteboard:wb_alpha?h=480)',
      '```md',
      '![代码里的示例](whiteboard:wb_ignored)',
      '```',
      '![草图](whiteboard:wb_beta)',
    ].join('\n');
    const blocks = findStandaloneWhiteboardBlocks(md, new Set([3, 4, 5]));
    expect(blocks.length).toBe(2);
    expect(blocks[0].boardId).toBe('wb_alpha');
    expect(blocks[0].height).toBe(480);
    expect(blocks[0].lineNumber).toBe(2);
    expect(blocks[1].boardId).toBe('wb_beta');
    expect(blocks[1].height).toBe(WHITEBOARD_DEFAULT_HEIGHT);
    expect(blocks[1].lineNumber).toBe(6);
  });
});
