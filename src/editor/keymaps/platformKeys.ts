import type { EditorActionId } from '@/types';

/**
 * Reliable macOS / Apple platform detection (SSR & test safe).
 */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaDataPlatform = (
    navigator as Navigator & { userAgentData?: { platform?: string } }
  ).userAgentData?.platform;
  const platform = uaDataPlatform || navigator.platform || navigator.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/**
 * True while the user is actively composing text in a CJK / dead-key IME.
 * Shortcuts must never fire during composition.
 */
export function isImeComposing(event: KeyboardEvent): boolean {
  return Boolean(
    event.isComposing ||
      event.key === 'Process' ||
      (typeof event.keyCode === 'number' && event.keyCode === 229)
  );
}

/**
 * Platform-aware primary modifier check:
 * - macOS: strictly Command (metaKey) without Ctrl, keeping Ctrl 100% pure for Emacs.
 * - Windows / Linux: strictly Ctrl without Win/Meta.
 */
export function isPrimaryMod(
  event: KeyboardEvent,
  isMac: boolean = isMacPlatform()
): boolean {
  return isMac
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

/**
 * Canonical browser-safe shortcut specification per EditorActionId.
 * Uses `Mod` (⌘ on macOS, Ctrl on Windows/Linux), `Alt` (⌥ / Alt),
 * `Shift` (⇧ / Shift), `Ctrl` (⌃ / Ctrl).
 */
export const ACTION_SHORTCUT_SPECS: Partial<Record<EditorActionId, string>> = {
  // File
  'file.new': 'Mod-Alt-n',
  'file.open': 'Mod-o',
  'file.save': 'Mod-s',
  'file.printPdf': 'Mod-p',

  // Edit
  'edit.undo': 'Mod-z',
  'edit.redo': 'Mod-Shift-z',
  'edit.find': 'Mod-f',
  'edit.searchWorkspace': 'Mod-Shift-f',
  'edit.replace': 'Mod-Alt-r',
  'edit.selectAll': 'Mod-a',

  // Paragraph & Blocks (Mod-Alt-* is 100% safe from browser tab/window/zoom hijacking)
  'block.h1': 'Mod-Alt-1',
  'block.h2': 'Mod-Alt-2',
  'block.h3': 'Mod-Alt-3',
  'block.h4': 'Mod-Alt-4',
  'block.h5': 'Mod-Alt-5',
  'block.h6': 'Mod-Alt-6',
  'block.paragraph': 'Mod-Alt-0',
  'block.headingIncrease': 'Mod-Alt-=',
  'block.headingDecrease': 'Mod-Alt--',
  'block.table': 'Mod-Alt-t',
  'block.codeFence': 'Mod-Alt-c',
  'block.mathBlock': 'Mod-Alt-m',
  'block.quote': 'Mod-Shift-.',
  'block.orderedList': 'Mod-Shift-7',
  'block.bulletList': 'Mod-Shift-8',
  'block.taskList': 'Mod-Shift-9',

  // Format
  'format.document': 'Alt-Shift-f',
  'format.bold': 'Mod-b',
  'format.italic': 'Mod-i',
  'format.underline': 'Mod-u',
  'format.code': 'Mod-e',
  'format.strike': 'Alt-Shift-5',
  'format.highlight': 'Mod-Shift-h',
  'format.link': 'Mod-k',
  'format.image': 'Alt-Shift-i',
  'format.clear': 'Mod-\\',

  // View & Modes
  'view.toggleSidebar': 'Mod-Shift-l',
  'view.toggleSourceMode': 'Mod-/',
  'view.togglePresentationMode': 'Mod-Alt-p',
  'view.toggleFocusMode': 'F8',
  'view.toggleTypewriterMode': 'F9',
  'view.toggleZenMode': 'F10',
  'view.commandPalette': 'Mod-Shift-p',
};

function formatSingleShortcut(spec: string, isMac: boolean): string {
  const trimmed = spec.trim();
  if (!trimmed) return '';

  // Keep Emacs notation (C-*, M-*, C-x *) as-is
  if (/^(?:C-|M-|ESC\s)/.test(trimmed)) {
    return trimmed;
  }

  // Split tokens while preserving trailing `-` key (e.g. `Mod-Alt--`)
  const parts: string[] = [];
  let cursor = trimmed;
  while (cursor.length > 0) {
    if (cursor === '-') {
      parts.push('-');
      break;
    }
    const dashIdx = cursor.indexOf('-');
    if (dashIdx === -1) {
      parts.push(cursor);
      break;
    }
    if (dashIdx === 0) {
      parts.push('-');
      cursor = cursor.slice(1);
    } else {
      parts.push(cursor.slice(0, dashIdx));
      cursor = cursor.slice(dashIdx + 1);
    }
  }

  const keyPart = parts.pop() ?? '';
  const mods = parts;

  const prettyKey =
    keyPart.length === 1 ? keyPart.toUpperCase() : keyPart;

  if (isMac) {
    const order = ['Ctrl', 'Alt', 'Shift', 'Mod'];
    const sortedMods = [...mods].sort(
      (a, b) => order.indexOf(a) - order.indexOf(b)
    );
    const macSymbols: Record<string, string> = {
      Mod: '⌘',
      Ctrl: '⌃',
      Alt: '⌥',
      Shift: '⇧',
    };
    return `${sortedMods.map((m) => macSymbols[m] ?? m).join('')}${prettyKey}`;
  }

  const winOrder = ['Mod', 'Ctrl', 'Alt', 'Shift'];
  const sortedMods = [...mods].sort(
    (a, b) => winOrder.indexOf(a) - winOrder.indexOf(b)
  );
  const winLabels: Record<string, string> = {
    Mod: 'Ctrl',
    Ctrl: 'Ctrl',
    Alt: 'Alt',
    Shift: 'Shift',
  };
  const dedupedMods = Array.from(
    new Set(sortedMods.map((m) => winLabels[m] ?? m))
  );
  return dedupedMods.length > 0
    ? `${dedupedMods.join('+')}+${prettyKey}`
    : prettyKey;
}

/**
 * Formats a canonical shortcut spec (or `/` separated list) into native
 * macOS (`⌘⌥1`, `⌥⇧F`) or Windows/Linux (`Ctrl+Alt+1`, `Alt+Shift+F`) text.
 */
export function formatShortcut(
  spec: string | undefined,
  isMac: boolean = isMacPlatform()
): string | undefined {
  if (!spec) return undefined;
  return spec
    .split(/\s+\/\s+/)
    .map((part) => formatSingleShortcut(part, isMac))
    .join(' / ');
}

/**
 * Convenience helper to format the canonical shortcut for an EditorActionId.
 */
export function getActionShortcutLabel(
  action: EditorActionId,
  isMac: boolean = isMacPlatform()
): string | undefined {
  if (action === 'edit.redo' && !isMac) {
    return 'Ctrl+Y';
  }
  return formatShortcut(ACTION_SHORTCUT_SPECS[action], isMac);
}

/**
 * Converts legacy macOS-symbol strings (like `⌘⇧P`, `⌥⌘Q`, `⌘1`) into
 * Windows/Linux notation when running on non-macOS platforms.
 */
export function adaptShortcutLabel(
  label: string | undefined,
  isMac: boolean = isMacPlatform()
): string | undefined {
  if (!label || isMac) return label;
  return label
    .split(/\s+\/\s+/)
    .map((segment) => {
      if (!/[⌘⌥⇧⌃]/.test(segment)) return segment;
      const hasCtrl = segment.includes('⌃');
      const hasMod = segment.includes('⌘');
      const hasAlt = segment.includes('⌥');
      const hasShift = segment.includes('⇧');
      const key = segment.replace(/[⌘⌥⇧⌃]/g, '');
      const mods: string[] = [];
      if (hasMod || hasCtrl) mods.push('Ctrl');
      if (hasAlt) mods.push('Alt');
      if (hasShift) mods.push('Shift');
      return mods.length > 0 ? `${mods.join('+')}+${key}` : key;
    })
    .join(' / ');
}

/**
 * Set of physical codes where Windows `Ctrl+<key>` belongs to Emacs when Emacs mode is active.
 * All `Ctrl+Alt+*`, `Ctrl+Shift+*`, `Alt+Shift+*`, and Function keys remain available for Typora!
 */
const WINDOWS_EMACS_CTRL_CODES = new Set([
  'KeyA',
  'KeyB',
  'KeyD',
  'KeyE',
  'KeyF',
  'KeyG',
  'KeyH',
  'KeyJ',
  'KeyK',
  'KeyL',
  'KeyN',
  'KeyO',
  'KeyP',
  'KeyR',
  'KeyS',
  'KeyT',
  'KeyU',
  'KeyV',
  'KeyW',
  'KeyX',
  'KeyY',
  'Slash',
  'Minus',
  'Space',
]);

/**
 * Resolves a DOM KeyboardEvent via physical `event.code` into an `EditorActionId`.
 * Works reliably across macOS (Option dead keys), Windows, Linux, Chrome, Safari,
 * Edge, and Firefox without browser tab/window/DevTools/LogOut collisions.
 */
export function matchTyporaDomShortcut(
  event: KeyboardEvent,
  options: { isMac?: boolean; emacsMode?: boolean; globalOnly?: boolean } = {}
): EditorActionId | null {
  if (isImeComposing(event)) return null;

  const isMac = options.isMac ?? isMacPlatform();
  const emacsMode = options.emacsMode ?? false;
  const globalOnly = options.globalOnly ?? false;

  const code = event.code || '';
  const key = event.key || '';
  const mod = isPrimaryMod(event, isMac);
  const alt = event.altKey;
  const shift = event.shiftKey;
  const ctrl = event.ctrlKey;
  const meta = event.metaKey;

  // --- Function keys (work everywhere on macOS & Windows) ---
  if (!mod && !alt && !shift && !ctrl && !meta) {
    if (key === 'F1' || code === 'F1') return 'view.commandPalette';
    if (key === 'F8' || code === 'F8') return 'view.toggleFocusMode';
    if (key === 'F9' || code === 'F9') return 'view.toggleTypewriterMode';
    if (key === 'F10' || code === 'F10') return 'view.toggleZenMode';
  }

  // --- Alt + Shift (100% browser-safe on macOS & Windows, immune to macOS Option dead keys!) ---
  if (alt && shift && !ctrl && !meta) {
    if (code === 'KeyF') return 'format.document';
    if (code === 'Digit8') return 'view.toggleFocusMode';
    if (code === 'Digit9') return 'view.toggleTypewriterMode';
    if (code === 'KeyZ') return 'view.toggleZenMode';
    if (!globalOnly) {
      if (code === 'Digit5') return 'format.strike';
      if (code === 'KeyI') return 'format.image';
    }
  }

  // --- Mod + Alt (⌘⌥ on macOS, Ctrl+Alt on Windows — 100% browser-safe!) ---
  if (mod && alt && !shift) {
    if (code === 'KeyN') return 'file.new';
    if (code === 'KeyP') return 'view.togglePresentationMode';
    if (code === 'KeyL') return 'view.toggleSidebar';
    if (code === 'KeyZ') return 'view.toggleZenMode';
    if (code === 'Slash') return 'view.toggleSourceMode';
    if (code === 'KeyR') return 'edit.replace';

    if (!globalOnly) {
      if (code === 'Digit1') return 'block.h1';
      if (code === 'Digit2') return 'block.h2';
      if (code === 'Digit3') return 'block.h3';
      if (code === 'Digit4') return 'block.h4';
      if (code === 'Digit5') return 'block.h5';
      if (code === 'Digit6') return 'block.h6';
      if (code === 'Digit0') return 'block.paragraph';
      if (code === 'Equal') return 'block.headingIncrease';
      if (code === 'Minus') return 'block.headingDecrease';
      if (code === 'KeyT') return 'block.table';
      if (code === 'KeyC') return 'block.codeFence';
      if (code === 'KeyM') return 'block.mathBlock';
      if (code === 'KeyQ') return 'block.quote';
      if (code === 'KeyO') return 'block.orderedList';
      if (code === 'KeyU') return 'block.bulletList';
      if (code === 'KeyX') return 'block.taskList';
      if (code === 'KeyH') return 'format.highlight';
    }
  }

  // --- Mod + Shift (⌘⇧ on macOS, Ctrl+Shift on Windows) ---
  if (mod && shift && !alt) {
    if (code === 'KeyP') return 'view.commandPalette';
    if (code === 'KeyF') return 'edit.searchWorkspace';
    if (code === 'KeyL') return 'view.toggleSidebar';

    if (!globalOnly) {
      if (code === 'Period') return 'block.quote';
      if (code === 'Digit7') return 'block.orderedList';
      if (code === 'Digit8') return 'block.bulletList';
      if (code === 'Digit9') return 'block.taskList';
      if (code === 'KeyK') return 'block.codeFence';
      if (code === 'KeyM') return 'block.mathBlock';
      if (code === 'KeyO') return 'block.orderedList';
      if (code === 'KeyU') return 'block.bulletList';
      if (code === 'KeyX') return 'block.taskList';
      if (code === 'KeyS') return 'format.strike';
      if (code === 'KeyH') return 'format.highlight';
    }
  }

  // --- Plain Mod (⌘ on macOS, Ctrl on Windows) ---
  if (mod && !alt && !shift) {
    // On Windows with Emacs mode active inside the editor, yield Ctrl+<emacs-key> to Emacs
    if (!isMac && emacsMode && !globalOnly && WINDOWS_EMACS_CTRL_CODES.has(code)) {
      return null;
    }

    if (code === 'KeyS') return 'file.save';
    if (code === 'KeyO') return 'file.open';
    if (code === 'KeyP') return 'file.printPdf';
    if (code === 'Slash') return 'view.toggleSourceMode';

    if (!globalOnly) {
      if (code === 'KeyB') return 'format.bold';
      if (code === 'KeyI') return 'format.italic';
      if (code === 'KeyU') return 'format.underline';
      if (code === 'KeyE') return 'format.code';
      if (code === 'KeyK') return 'format.link';
      if (code === 'Backslash') return 'format.clear';

      // PWA standalone fallbacks (in regular browser tabs these are handled by Mod-Alt-*)
      if (code === 'Digit1') return 'block.h1';
      if (code === 'Digit2') return 'block.h2';
      if (code === 'Digit3') return 'block.h3';
      if (code === 'Digit4') return 'block.h4';
      if (code === 'Digit5') return 'block.h5';
      if (code === 'Digit6') return 'block.h6';
      if (code === 'Digit0') return 'block.paragraph';
      if (code === 'Equal') return 'block.headingIncrease';
      if (code === 'Minus') return 'block.headingDecrease';
    }
  }

  // --- macOS Typora classic Ctrl+` for inline code (non-conflicting with Emacs) ---
  if (!globalOnly && ctrl && !meta && !alt && !shift && code === 'Backquote') {
    return 'format.code';
  }

  return null;
}

/**
 * True if a Windows/Linux `Ctrl+Alt+*` chord belongs to a browser-safe Typora action
 * and should NOT be eaten by Emacs's `C-M-*` handler.
 */
export function isBrowserSafeTyporaChordOnWindows(
  event: KeyboardEvent,
  isMac: boolean = isMacPlatform()
): boolean {
  if (isMac) return false;
  if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey) {
    return false;
  }
  return matchTyporaDomShortcut(event, { isMac: false, emacsMode: true }) !== null;
}
