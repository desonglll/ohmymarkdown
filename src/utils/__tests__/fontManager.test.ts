import { describe, expect, test } from 'bun:test';
import {
  CJK_FONT_PRESETS,
  FONT_PAIRING_PRESETS,
  LATIN_FONT_PRESETS,
  MONO_FONT_PRESETS,
  computeFontStacks,
  findCjkFont,
  findLatinFont,
  findMonoFont,
  resolveFontStylesheetUrl,
  sanitizeExternalCssUrl,
} from '../fontManager';

describe('Client-side External CDN Font Manager', () => {
  test('system default fonts produce zero network URLs and leave theme defaults untouched', () => {
    const res = computeFontStacks({
      cjkFont: 'system',
      latinFont: 'system',
      monoFont: 'system',
      fontCdnSource: 'mirror',
      customFontCssUrl: '',
      customFontFamily: '',
    });
    expect(res.bodyStack).toBeNull();
    expect(res.headingStack).toBeNull();
    expect(res.monoStack).toBeNull();
    expect(res.stylesheetUrls).toEqual([]);
  });

  test('resolves China mirror (fonts.loli.net) vs Google Fonts official URLs without origin traffic', () => {
    const inter = findLatinFont('inter');
    const notoSerif = findCjkFont('noto-serif-sc');
    const wenkai = findCjkFont('lxgw-wenkai');
    const maple = findMonoFont('maple-mono');

    expect(resolveFontStylesheetUrl(inter, 'mirror')).toContain('https://fonts.loli.net/css2?');
    expect(resolveFontStylesheetUrl(inter, 'google')).toContain('https://fonts.googleapis.com/css2?');
    expect(resolveFontStylesheetUrl(notoSerif, 'mirror')).toContain('Noto+Serif+SC');
    expect(resolveFontStylesheetUrl(wenkai, 'mirror')).toBe(
      'https://fontsapi.zeoseven.com/292/main/result.css'
    );
    expect(resolveFontStylesheetUrl(maple, 'mirror')).toBe(
      'https://fontsapi.zeoseven.com/442/main/result.css'
    );
    expect(resolveFontStylesheetUrl(maple, 'google')).toContain('cdn.jsdelivr.net');
  });

  test('orders Latin font before CJK font in harmonized body stack and supports custom external CSS', () => {
    const res = computeFontStacks({
      cjkFont: 'lxgw-wenkai',
      latinFont: 'lora',
      monoFont: 'maple-mono',
      fontCdnSource: 'mirror',
      customFontCssUrl: 'https://cdn.example.com/my-font.css',
      customFontFamily: 'MyCustomFont',
    });

    expect(res.bodyStack).toContain('"MyCustomFont", "Lora", "LXGW WenKai"');
    expect(res.monoStack).toContain('"Maple Mono NF CN"');
    expect(res.stylesheetUrls.length).toBe(4);
    expect(res.stylesheetUrls.every((u) => u.url.startsWith('https://'))).toBe(true);
  });

  test('sanitizes custom external font URLs safely (rejects javascript: and malformed URLs)', () => {
    expect(sanitizeExternalCssUrl('https://fonts.googleapis.com/css2?family=Inter')).toBe(
      'https://fonts.googleapis.com/css2?family=Inter'
    );
    expect(sanitizeExternalCssUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalCssUrl('not-a-url')).toBeNull();
    expect(sanitizeExternalCssUrl('   ')).toBeNull();
  });

  test('all one-click font pairings reference valid CJK, Latin, and Mono preset IDs', () => {
    const cjkIds = new Set(CJK_FONT_PRESETS.map((f) => f.id));
    const latinIds = new Set(LATIN_FONT_PRESETS.map((f) => f.id));
    const monoIds = new Set(MONO_FONT_PRESETS.map((f) => f.id));

    for (const pair of FONT_PAIRING_PRESETS) {
      expect(cjkIds.has(pair.cjkFont)).toBe(true);
      expect(latinIds.has(pair.latinFont)).toBe(true);
      expect(monoIds.has(pair.monoFont)).toBe(true);
    }
  });
});
