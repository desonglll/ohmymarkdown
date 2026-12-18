import {
  ARIAL,
  MONO,
  SANS,
  SERIF,
  TIMES,
  auditTextLayout,
  decimalSeparatorOf,
  defaultMeasurer,
  paragraphNumberLabels,
  renderSlideLayoutToSvg as rawRenderSlideLayoutToSvg,
  renderSlideToSvg as rawRenderSlideToSvg,
  renderTextEffectsSvg,
  resolveTextBodyRect,
  shapeAutoFitScale,
  shapeTextAnchorOffset,
  shapeTextRect,
  substituteFamily,
  textColumnsStyle,
  textUnderlineStyle,
  verticalTextStyle,
  type FontSpec,
  type MeasureResult,
  type RenderSlideOptions,
  type TextMeasurer,
} from '@office-kit/pptx-preview';

export {
  ARIAL,
  MONO,
  SANS,
  SERIF,
  TIMES,
  auditTextLayout,
  decimalSeparatorOf,
  defaultMeasurer,
  paragraphNumberLabels,
  renderTextEffectsSvg,
  resolveTextBodyRect,
  shapeAutoFitScale,
  shapeTextAnchorOffset,
  shapeTextRect,
  substituteFamily,
  textColumnsStyle,
  textUnderlineStyle,
  verticalTextStyle,
};

export type {
  AuditTextLayoutOptions,
  FontSpec,
  MeasureResult,
  RenderSlideOptions,
  ShapeAutoFitScaleOptions,
  TextAuditIssue,
  TextLayoutMode,
  TextMeasurer,
  TextRectFractions,
  VerticalTextStyle,
} from '@office-kit/pptx-preview';

const GENERIC_FAMILIES = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
]);

const MONO_PATTERN =
  /\b(mono|monospace|courier|consolas|menlo|monaco|fira code|jetbrains|source code|cascadia|inconsolata)\b/i;

const SERIF_PATTERN =
  /(\b(times|cambria|georgia|garamond|palatino|caladea|book antiqua|baskerville|didot|bodoni)\b|\bsimsun\b|\bnsimsun\b|\bsongti\b|\bstsong\b|\bfangsong\b|\bkaiti\b|\bstkaiti\b|宋体|仿宋|楷体|明朝|(?<!sans-)serif)/i;

/**
 * Maps authored OOXML font names to generic browser CSS font families so that
 * Canvas 2D `measureText` and SVG `<text font-family="...">` always resolve to
 * the exact same OS Latin + CJK fallback glyphs across Safari, Chrome, and Firefox.
 *
 * Must return a single unquoted family name (never a comma-separated CSS list)
 * because `@office-kit/pptx-preview`'s `cssFamilyName()` wraps non-identifier
 * strings in quotes.
 */
export function resolveBrowserSvgFamily(family: string | null | undefined): string {
  if (!family) return 'sans-serif';
  const trimmed = family.trim();
  if (!trimmed) return 'sans-serif';
  if (MONO_PATTERN.test(trimmed)) return 'monospace';
  if (SERIF_PATTERN.test(trimmed)) return 'serif';
  return 'sans-serif';
}

function formatCanvasFontFamily(family: string): string {
  if (GENERIC_FAMILIES.has(family.toLowerCase())) return family;
  return `"${family.replace(/["\\]/g, '\\$&')}"`;
}

let cachedCanvasMeasurer: TextMeasurer | null | undefined;

/**
 * Browser Canvas 2D text measurer paired with `textLayout: 'svg'`.
 * Falls back to `defaultMeasurer` in non-browser environments (Node/Bun tests).
 */
export function getBrowserCanvasMeasurer(): TextMeasurer {
  if (cachedCanvasMeasurer !== undefined) {
    return cachedCanvasMeasurer ?? defaultMeasurer;
  }
  if (typeof document === 'undefined') {
    cachedCanvasMeasurer = null;
    return defaultMeasurer;
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) {
      cachedCanvasMeasurer = null;
      return defaultMeasurer;
    }

    const supportsLetterSpacing = 'letterSpacing' in context;
    const supportsFontKerning = 'fontKerning' in context;

    cachedCanvasMeasurer = (text: string, spec: FontSpec): MeasureResult => {
      const style = spec.italic ? 'italic' : 'normal';
      const weight = spec.bold ? 'bold' : 'normal';
      const familyCss = formatCanvasFontFamily(spec.family);
      context.font = `${style} ${weight} ${spec.sizePx}px ${familyCss}`;

      if (supportsFontKerning) {
        try {
          (context as CanvasRenderingContext2D & { fontKerning?: string }).fontKerning =
            spec.kerning === false ? 'none' : 'normal';
        } catch {
          // Ignore unsupported kerning value
        }
      }

      let manualLetterSpacing = 0;
      if (supportsLetterSpacing) {
        try {
          (context as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing =
            `${spec.letterSpacingPx}px`;
        } catch {
          manualLetterSpacing = spec.letterSpacingPx;
        }
      } else {
        manualLetterSpacing = spec.letterSpacingPx;
      }

      const metrics = context.measureText(text);
      let widthPx = metrics.width;
      if (manualLetterSpacing !== 0) {
        const charCount = [...text].length;
        if (charCount > 1) {
          widthPx += manualLetterSpacing * (charCount - 1);
        }
      }

      const hasBoxMetrics =
        typeof metrics.fontBoundingBoxAscent === 'number' &&
        Number.isFinite(metrics.fontBoundingBoxAscent) &&
        metrics.fontBoundingBoxAscent > 0 &&
        typeof metrics.fontBoundingBoxDescent === 'number' &&
        Number.isFinite(metrics.fontBoundingBoxDescent) &&
        metrics.fontBoundingBoxDescent >= 0;

      const hasInkMetrics =
        typeof metrics.actualBoundingBoxAscent === 'number' &&
        Number.isFinite(metrics.actualBoundingBoxAscent) &&
        typeof metrics.actualBoundingBoxDescent === 'number' &&
        Number.isFinite(metrics.actualBoundingBoxDescent);

      return {
        widthPx,
        ...(hasBoxMetrics
          ? {
              ascentPx: metrics.fontBoundingBoxAscent,
              descentPx: metrics.fontBoundingBoxDescent,
              lineGapPx: 0,
            }
          : {}),
        ...(hasInkMetrics
          ? {
              inkAscentPx: metrics.actualBoundingBoxAscent,
              inkDescentPx: metrics.actualBoundingBoxDescent,
            }
          : {}),
      };
    };
    return cachedCanvasMeasurer;
  } catch {
    cachedCanvasMeasurer = null;
    return defaultMeasurer;
  }
}

function withSvgTextDefaults<T extends RenderSlideOptions>(opts?: T): T {
  const mode = opts?.textLayout ?? 'svg';
  if (mode !== 'svg') {
    return (opts ?? {}) as T;
  }
  return {
    ...opts,
    textLayout: 'svg',
    measureText: opts?.measureText ?? getBrowserCanvasMeasurer(),
    resolveFamily: opts?.resolveFamily ?? resolveBrowserSvgFamily,
  } as T;
}

/**
 * Safari/WebKit breaks SVG viewBox scaling for `<foreignObject>` children that use
 * CSS `translate:` / flex composited layers, causing slide text boxes and thumbnails
 * to paint at unscaled 1:1 CSS pixels and overflow outside the slide canvas.
 *
 * Defaulting `renderSlideToSvg` and `renderSlideLayoutToSvg` to pure native SVG
 * text (`textLayout: 'svg'`) backed by Canvas 2D font metrics completely eliminates
 * `<foreignObject>` misalignment at every zoom level and thumbnail size.
 */
export const renderSlideToSvg: typeof rawRenderSlideToSvg = (pres, slide, opts) =>
  rawRenderSlideToSvg(pres, slide, withSvgTextDefaults(opts));

export const renderSlideLayoutToSvg: typeof rawRenderSlideLayoutToSvg = (pres, layout, opts) =>
  rawRenderSlideLayoutToSvg(pres, layout, withSvgTextDefaults(opts));
