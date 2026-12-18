import React, { useEffect, useMemo, useState } from 'react';
import { FileText, KeyReturn } from '@phosphor-icons/react';
import type {
  CommandDescriptor,
  EditorActionId,
  MarkdownDocument,
} from '../types';
import { adaptShortcutLabel, getActionShortcutLabel } from '../editor/keymaps';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui';

export interface CommandPaletteProps {
  open: boolean;
  mode?: 'commands' | 'buffers';
  commands: CommandDescriptor[];
  documents?: MarkdownDocument[];
  activeDocumentId?: string | null;
  onClose: () => void;
  onExecute?: (command: CommandDescriptor) => void;
  onSelectCommand?: (command: CommandDescriptor) => void;
  onSelectDocument?: (docId: string) => void;
}

const CATEGORY_ORDER: Array<CommandDescriptor['category']> = [
  'File',
  'Edit',
  'Paragraph',
  'Format',
  'View',
  'Theme',
  'Emacs',
  'Help',
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  mode = 'commands',
  commands,
  documents = [],
  activeDocumentId = null,
  onClose,
  onExecute,
  onSelectCommand,
  onSelectDocument,
}) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) {
      setQuery('');
    }
  }, [open]);

  const groupedCommands = useMemo(() => {
    const map = new Map<string, CommandDescriptor[]>();
    for (const cmd of commands) {
      const list = map.get(cmd.category);
      if (list) {
        list.push(cmd);
      } else {
        map.set(cmd.category, [cmd]);
      }
    }
    const ordered: Array<[string, CommandDescriptor[]]> = [];
    for (const cat of CATEGORY_ORDER) {
      const list = map.get(cat);
      if (list && list.length > 0) {
        ordered.push([cat, list]);
        map.delete(cat);
      }
    }
    for (const [cat, list] of map.entries()) {
      if (list.length > 0) {
        ordered.push([cat, list]);
      }
    }
    return ordered;
  }, [commands]);

  const handleSelectCommand = (cmd: CommandDescriptor) => {
    onClose();
    onExecute?.(cmd);
    onSelectCommand?.(cmd);
  };

  const handleSelectDocument = (docId: string) => {
    onClose();
    onSelectDocument?.(docId);
  };

  const handleCommandKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent?.isComposing || event.keyCode === 229) return;
    if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'g') {
      event.preventDefault();
      onClose();
    }
  };

  const isBufferMode = mode === 'buffers';
  const totalCount = isBufferMode ? documents.length : commands.length;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && open) {
          onClose();
        }
      }}
    >
      <DialogContent
        position="top"
        className="max-w-[600px] p-0 overflow-hidden"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
        }}
      >
        <DialogTitle className="sr-only">
          {isBufferMode ? 'Switch Buffer (C-x b)' : 'Command Palette (M-x)'}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {isBufferMode
            ? 'Search and switch between open Markdown documents.'
            : 'Search and run editor commands by name, Emacs symbol, or category.'}
        </DialogDescription>

        <Command
          loop
          onKeyDown={handleCommandKeyDown}
          className="rounded-xl"
        >
          <CommandInput
            value={query}
            onValueChange={setQuery}
            autoFocus
            prefixBadge={
              <span
                className="px-2 py-0.5 rounded font-mono text-[12px] font-semibold shrink-0"
                style={{
                  backgroundColor: 'var(--active-item-bg)',
                  color: 'var(--accent-color)',
                }}
              >
                {isBufferMode ? 'C-x b' : 'M-x'}
              </span>
            }
            placeholder={
              isBufferMode
                ? 'Switch to document by title, folder, or tag…'
                : 'Run command by name or Emacs symbol (e.g. toggle-source-mode)…'
            }
            aria-label={isBufferMode ? 'Filter documents' : 'Filter commands'}
            className="text-[16px] md:text-[13.5px]"
          />

          <CommandList className="max-h-[380px]">
            <CommandEmpty>
              {isBufferMode ? 'No documents match ' : 'No commands match '}
              {query.trim() ? <span className="font-mono">“{query}”</span> : 'your query'}
            </CommandEmpty>

            {isBufferMode ? (
              <CommandGroup heading="Open Buffers">
                {documents.map((doc) => {
                  const isActive = doc.id === activeDocumentId;
                  const keywords = [
                    doc.title,
                    doc.folder,
                    ...(doc.tags ?? []),
                  ].filter(Boolean);
                  return (
                    <CommandItem
                      key={doc.id}
                      value={`${doc.title} ${doc.folder} ${doc.id}`}
                      keywords={keywords}
                      onSelect={() => handleSelectDocument(doc.id)}
                      className="px-3 py-2"
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-2.5">
                        <FileText
                          size={15}
                          weight="duotone"
                          className="shrink-0"
                          style={{
                            color: isActive
                              ? 'var(--accent-color)'
                              : 'var(--muted-text-color)',
                          }}
                        />
                        <div className="min-w-0 flex-1">
                          <div
                            className="text-[13px] font-medium truncate"
                            style={{
                              color: isActive
                                ? 'var(--accent-color)'
                                : 'var(--heading-color)',
                            }}
                          >
                            {doc.title}
                          </div>
                          <div
                            className="text-[11px] truncate"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            {doc.folder || 'Notes'}
                            {doc.tags && doc.tags.length > 0
                              ? ` · ${doc.tags.map((tg) => `#${tg}`).join(' ')}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      {isActive ? (
                        <CommandShortcut
                          style={{ color: 'var(--accent-color)' }}
                        >
                          active
                        </CommandShortcut>
                      ) : null}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ) : (
              groupedCommands.map(([category, items]) => (
                <CommandGroup key={category} heading={category}>
                  {items.map((cmd, idx) => {
                    const resolvedShortcut = cmd.shortcut
                      ? getActionShortcutLabel(cmd.id as EditorActionId) ??
                        adaptShortcutLabel(cmd.shortcut)
                      : null;
                    const keywords = [
                      cmd.title,
                      cmd.emacsName,
                      cmd.category,
                      cmd.description,
                      cmd.emacsShortcut,
                      resolvedShortcut ?? undefined,
                    ].filter((v): v is string => Boolean(v));

                    return (
                      <CommandItem
                        key={`${cmd.id}-${idx}`}
                        value={`${cmd.title} ${cmd.emacsName} ${cmd.category} ${cmd.id}`}
                        keywords={keywords}
                        onSelect={() => handleSelectCommand(cmd)}
                        className="px-3 py-2 gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div
                            className="text-[13px] font-medium truncate"
                            style={{ color: 'var(--heading-color)' }}
                          >
                            {cmd.title}
                          </div>
                          <div
                            className="text-[11px] font-mono mt-0.5 truncate"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            {cmd.emacsName}
                            {cmd.description ? ` — ${cmd.description}` : ''}
                          </div>
                        </div>

                        {/* Typora + Emacs Shortcut Pills */}
                        {(cmd.emacsShortcut || resolvedShortcut) ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {cmd.emacsShortcut ? (
                              <CommandShortcut
                                className="ml-0"
                                style={{ color: 'var(--accent-color)' }}
                                title="Emacs shortcut"
                              >
                                {cmd.emacsShortcut}
                              </CommandShortcut>
                            ) : null}
                            {resolvedShortcut ? (
                              <CommandShortcut
                                className="ml-0"
                                style={{ color: 'var(--text-color)' }}
                                title="Typora shortcut"
                              >
                                {resolvedShortcut}
                              </CommandShortcut>
                            ) : null}
                          </div>
                        ) : null}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ))
            )}
          </CommandList>

          {/* Footer Hint */}
          <div
            className="px-3.5 py-2 border-t flex items-center justify-between text-[11px]"
            style={{
              borderColor: 'var(--subtle-border-color)',
              backgroundColor: 'var(--status-bg-color)',
              color: 'var(--muted-text-color)',
            }}
          >
            <div className="flex items-center gap-3">
              <span>
                <strong className="font-mono">↑/↓</strong> or{' '}
                <strong className="font-mono">C-p/C-n</strong> navigate
              </span>
              <span className="inline-flex items-center gap-1">
                <KeyReturn className="w-3 h-3" weight="regular" /> run
              </span>
              <span>
                <strong className="font-mono">Esc / C-g</strong> cancel
              </span>
            </div>
            <span>
              {totalCount} {isBufferMode ? 'buffers' : 'commands'}
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
};
