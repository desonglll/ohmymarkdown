/**
 * Authentic Emacs Kill Ring implementation.
 * Maintains up to 60 killed/copied text entries with consecutive kill appending
 * and M-y yank-pop rotation, plus safe non-blocking clipboard syncing.
 */

export class KillRing {
  private entries: string[] = [];
  private pointer = 0;
  private readonly maxSize: number;

  constructor(maxSize = 60) {
    this.maxSize = Math.max(1, maxSize);
  }

  /**
   * Push killed or copied text onto the kill ring.
   * - When `append` is true, appends to the most recent entry (e.g. consecutive C-k / M-d).
   * - When `prepend` is true, prepends to the most recent entry (e.g. consecutive backward kills).
   */
  push(text: string, append = false, prepend = false): void {
    if (!text) return;

    if (append && this.entries.length > 0) {
      this.entries[0] = this.entries[0] + text;
      this.pointer = 0;
    } else if (prepend && this.entries.length > 0) {
      this.entries[0] = text + this.entries[0];
      this.pointer = 0;
    } else {
      this.entries.unshift(text);
      if (this.entries.length > this.maxSize) {
        this.entries.length = this.maxSize;
      }
      this.pointer = 0;
    }

    this.syncClipboard(this.entries[0]);
  }

  /**
   * Returns the entry at the current yank pointer without advancing it.
   */
  current(): string | null {
    if (this.entries.length === 0) return null;
    return this.entries[this.pointer] ?? this.entries[0] ?? null;
  }

  /**
   * Begins a fresh yank from the top of the kill ring (resets rotation pointer to 0).
   */
  yank(): string | null {
    if (this.entries.length === 0) return null;
    this.pointer = 0;
    return this.entries[0];
  }

  /**
   * Rotates the kill ring pointer (M-y) and returns the next older entry.
   */
  yankPop(): string | null {
    if (this.entries.length === 0) return null;
    this.pointer = (this.pointer + 1) % this.entries.length;
    return this.entries[this.pointer];
  }

  /**
   * Resets rotation pointer back to the most recent kill.
   */
  resetPointer(): void {
    this.pointer = 0;
  }

  get size(): number {
    return this.entries.length;
  }

  all(): string[] {
    return [...this.entries];
  }

  clear(): void {
    this.entries = [];
    this.pointer = 0;
  }

  private syncClipboard(text: string): void {
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        void navigator.clipboard.writeText(text).catch(() => {
          // Ignore clipboard permission errors in headless/sandboxed environments
        });
      }
    } catch {
      // Ignore clipboard errors in non-browser environments
    }
  }
}

/** Shared kill ring across editor sessions/buffers */
export const globalKillRing = new KillRing(60);
