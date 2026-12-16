import { stripNotesComment } from '../notes/noteStore';

function sanitizeFileName(title: string, ext: string): string {
  const base =
    (title || 'untitled')
      .replace(/\.md$/i, '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim() || 'untitled';
  return `${base}.${ext}`;
}

/**
 * Lightweight, zero-dependency `.md` file download helper so exporting raw
 * Markdown never pulls the `unified / remark / rehype` HTML export bundle.
 */
export function exportMarkdownFile(title: string, content: string): void {
  const fileName = sanitizeFileName(title, 'md');
  const cleanContent = stripNotesComment(content ?? '');
  const blob = new Blob([cleanContent], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
