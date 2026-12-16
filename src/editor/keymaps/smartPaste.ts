/**
 * Smart Paste URL-over-Selection helper (GitHub / Slack / Feishu / Notion UX).
 *
 * When the user selects a phrase (e.g. `Attention 论文`) and pastes a URL
 * (`https://arxiv.org/abs/1706.03762`), automatically wraps the selection as
 * `[Attention 论文](https://arxiv.org/abs/1706.03762)` instead of overwriting it.
 */

const HTTP_URL_RE = /^https?:\/\/[^\s<>"{}|\\^`[\]]+$/i;

export function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || !HTTP_URL_RE.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Return the wrapped Markdown link `[selectedText](url)` when pasting a URL
 * over a clean single-line text selection, or `null` to fall back to default paste.
 */
export function buildPasteUrlLink(
  selectedText: string,
  pastedText: string
): string | null {
  if (!selectedText || !pastedText) return null;
  if (selectedText.includes('\n') || selectedText.includes('\r')) return null;

  const trimmedSelected = selectedText.trim();
  if (!trimmedSelected) return null;

  // Don't double-wrap if the selection is already a URL or a Markdown link
  if (isValidHttpUrl(trimmedSelected)) return null;
  if (/^\[[^\]]+\]\([^)]+\)$/.test(trimmedSelected)) return null;

  const url = pastedText.trim();
  if (!isValidHttpUrl(url)) return null;

  const safeLabel = selectedText.replace(/\]/g, '\\]');
  const safeUrl = url.includes(')') ? `<${url}>` : url;
  return `[${safeLabel}](${safeUrl})`;
}
