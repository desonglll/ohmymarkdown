interface OpenFilePickerOptions {
  multiple?: boolean;
  excludeAcceptAllOption?: boolean;
  types?: Array<{
    description?: string;
    accept: Record<string, string[]>;
  }>;
}

interface SaveFilePickerOptions {
  suggestedName?: string;
  excludeAcceptAllOption?: boolean;
  types?: Array<{
    description?: string;
    accept: Record<string, string[]>;
  }>;
}

interface DirectoryPickerOptions {
  id?: string;
  mode?: 'read' | 'readwrite';
}

interface FileSystemWritableStreamLike {
  write: (data: string | Blob | BufferSource) => Promise<void>;
  close: () => Promise<void>;
}

export interface LocalFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<FileSystemWritableStreamLike>;
}

interface LocalDirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  values: () => AsyncIterable<LocalFileHandle | LocalDirectoryHandle>;
}

interface FileSystemWindow extends Window {
  showOpenFilePicker?: (options?: OpenFilePickerOptions) => Promise<LocalFileHandle[]>;
  showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<LocalFileHandle>;
  showDirectoryPicker?: (options?: DirectoryPickerOptions) => Promise<LocalDirectoryHandle>;
}

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown', '.mdown', '.mkd', '.txt']);

function isSupportedMarkdownFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  for (const ext of MARKDOWN_EXTENSIONS) {
    if (lower.endsWith(ext)) return true;
  }
  return false;
}

function ensureMarkdownExtension(name: string): string {
  const trimmed = name.trim() || 'Untitled.md';
  return /\.(md|markdown|txt)$/i.test(trimmed) ? trimmed : `${trimmed}.md`;
}

function triggerBlobDownload(content: string, fileName: string, mimeType = 'text/markdown;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openFileViaInputFallback(): Promise<{ title: string; content: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain';
    input.style.display = 'none';

    let settled = false;
    const finish = (result: { title: string; content: string } | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(result);
    };

    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      try {
        const content = await file.text();
        finish({ title: file.name, content });
      } catch {
        finish(null);
      }
    });

    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

function openFolderViaInputFallback(): Promise<Array<{ title: string; folder: string; content: string }>> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
    input.style.display = 'none';

    let settled = false;
    const finish = (result: Array<{ title: string; folder: string; content: string }>) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(result);
    };

    input.addEventListener('change', async () => {
      const files = Array.from(input.files ?? []);
      const results: Array<{ title: string; folder: string; content: string }> = [];

      for (const file of files) {
        if (!isSupportedMarkdownFile(file.name)) continue;
        try {
          const content = await file.text();
          const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
          const segments = relPath.split('/').filter(Boolean);
          const folder = segments.length > 1 ? segments.slice(0, -1).join('/') : 'Imported';
          results.push({ title: file.name, folder, content });
        } catch {
          // Skip unreadable files
        }
      }
      finish(results);
    });

    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    input.click();
  });
}

export async function openLocalMarkdownFile(): Promise<{
  title: string;
  content: string;
  handle?: FileSystemFileHandle;
} | null> {
  const fsWindow = window as FileSystemWindow;
  if (typeof fsWindow.showOpenFilePicker === 'function') {
    try {
      const handles = await fsWindow.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'Markdown & Text Files',
            accept: {
              'text/markdown': ['.md', '.markdown', '.mdown', '.mkd'],
              'text/plain': ['.txt'],
            },
          },
        ],
      });
      const handle = handles[0];
      if (!handle) return null;
      const file = await handle.getFile();
      const content = await file.text();
      return {
        title: file.name,
        content,
        handle: handle as unknown as FileSystemFileHandle,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return null;
      }
      // Fall back to classic file input if picker fails or is blocked
    }
  }

  return openFileViaInputFallback();
}

export async function saveLocalMarkdownFile(
  content: string,
  suggestedName: string,
  existingHandle?: FileSystemFileHandle
): Promise<FileSystemFileHandle | null> {
  const fileName = ensureMarkdownExtension(suggestedName);
  const fsWindow = window as FileSystemWindow;

  if (existingHandle) {
    try {
      const handle = existingHandle as unknown as LocalFileHandle;
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return existingHandle;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return null;
      }
      // Continue to save picker or download fallback
    }
  }

  if (typeof fsWindow.showSaveFilePicker === 'function') {
    try {
      const handle = await fsWindow.showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: 'Markdown File',
            accept: {
              'text/markdown': ['.md', '.markdown'],
            },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return handle as unknown as FileSystemFileHandle;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return null;
      }
      // Fall through to browser download
    }
  }

  triggerBlobDownload(content, fileName);
  return null;
}

async function collectDirectoryMarkdownFiles(
  dirHandle: LocalDirectoryHandle,
  prefix: string,
  out: Array<{ title: string; folder: string; content: string }>,
  depth = 0
): Promise<void> {
  if (depth > 4) return;
  for await (const entry of dirHandle.values()) {
    if (entry.kind === 'file') {
      if (!isSupportedMarkdownFile(entry.name)) continue;
      try {
        const file = await entry.getFile();
        const content = await file.text();
        out.push({
          title: entry.name,
          folder: prefix || dirHandle.name || 'Imported',
          content,
        });
      } catch {
        // Ignore unreadable files
      }
    } else if (entry.kind === 'directory') {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      await collectDirectoryMarkdownFiles(entry, nextPrefix, out, depth + 1);
    }
  }
}

export async function openLocalFolder(): Promise<
  Array<{ title: string; folder: string; content: string }>
> {
  const fsWindow = window as FileSystemWindow;
  if (typeof fsWindow.showDirectoryPicker === 'function') {
    try {
      const dirHandle = await fsWindow.showDirectoryPicker({ mode: 'read' });
      const results: Array<{ title: string; folder: string; content: string }> = [];
      await collectDirectoryMarkdownFiles(dirHandle, dirHandle.name, results);
      return results;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return [];
      }
      // Fall back to webkitdirectory input
    }
  }

  return openFolderViaInputFallback();
}

export function downloadTextFile(content: string, fileName: string, mimeType: string): void {
  triggerBlobDownload(content, fileName, mimeType);
}
