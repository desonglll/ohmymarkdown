import { describe, expect, test } from 'bun:test';
import {
  detectSlashTrigger,
  filterSlashCommands,
} from '../slashCommands';

describe('Notion/Feishu Slash Command Engine', () => {
  test('triggers cleanly at line start and after list/blockquote prefixes', () => {
    expect(detectSlashTrigger('/', 1)).toEqual({ from: 0, to: 1, query: '' });
    expect(detectSlashTrigger('/table', 6)).toEqual({ from: 0, to: 6, query: 'table' });
    expect(detectSlashTrigger('- /todo', 7)).toEqual({ from: 2, to: 7, query: 'todo' });
    expect(detectSlashTrigger('> /note', 7)).toEqual({ from: 2, to: 7, query: 'note' });
    expect(detectSlashTrigger('1. /ppt', 7)).toEqual({ from: 3, to: 7, query: 'ppt' });
  });

  test('never triggers inside URLs, inline code, prose mid-line, HTML closing tags, or protected code blocks', () => {
    expect(detectSlashTrigger('https://example.com', 8)).toBeNull();
    expect(detectSlashTrigger('<u>text</u>', 9)).toBeNull();
    expect(detectSlashTrigger('`code /table`', 12)).toBeNull();
    expect(detectSlashTrigger('Hello world /table', 18)).toBeNull();
    expect(detectSlashTrigger('```ts\n/table', 12, new Set([1, 2]))).toBeNull();
  });

  test('filters commands accurately across English, Chinese, and Pinyin queries', () => {
    expect(filterSlashCommands('biaoge')[0]?.id).toBe('table');
    expect(filterSlashCommands('表格')[0]?.id).toBe('table');
    expect(filterSlashCommands('ppt')[0]?.id).toBe('slide-break');
    expect(filterSlashCommands('gongshi')[0]?.id).toBe('math');
    expect(filterSlashCommands('mermaid')[0]?.id).toBe('mermaid');
    expect(filterSlashCommands('renwu')[0]?.id).toBe('task');
    expect(filterSlashCommands('nonexistent-xyz-999')).toEqual([]);
  });
});
