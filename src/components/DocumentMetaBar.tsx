import React, { useMemo, useRef, useState } from 'react';
import { Folder, Hash, Plus, X } from 'lucide-react';
import type { MarkdownDocument } from '../types';

export interface DocumentMetaBarProps {
  doc: MarkdownDocument;
  allFolders: string[];
  allTags: string[];
  hidden?: boolean;
  onMoveToFolder: (folder: string) => void;
  onChangeTags: (tags: string[]) => void;
}

/**
 * Unobtrusive Typora-grade metadata strip above the paper canvas for
 * changing the active document's folder and adding/removing `#tags`.
 */
export const DocumentMetaBar: React.FC<DocumentMetaBarProps> = ({
  doc,
  allFolders,
  allTags,
  hidden = false,
  onMoveToFolder,
  onChangeTags,
}) => {
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const tagInputRef = useRef<HTMLInputElement>(null);

  const folderOptions = useMemo(() => {
    const set = new Set<string>(['Notes', ...allFolders]);
    if (doc.folder) set.add(doc.folder);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allFolders, doc.folder]);

  const tagSuggestions = useMemo(() => {
    const existing = new Set((doc.tags ?? []).map((t) => t.toLowerCase()));
    const q = tagDraft.trim().toLowerCase();
    return allTags
      .filter((t) => !existing.has(t.toLowerCase()) && (!q || t.toLowerCase().includes(q)))
      .slice(0, 6);
  }, [allTags, doc.tags, tagDraft]);

  if (hidden) return null;

  const commitTag = (raw: string) => {
    const cleaned = raw.trim().replace(/^#+/, '').trim().slice(0, 32);
    if (cleaned) {
      const current = doc.tags ?? [];
      if (!current.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
        onChangeTags([...current, cleaned]);
      }
    }
    setTagDraft('');
    setAddingTag(false);
  };

  const removeTag = (target: string) => {
    onChangeTags((doc.tags ?? []).filter((t) => t !== target));
  };

  return (
    <div
      className="shrink-0 w-full border-b py-1.5 flex items-center justify-center select-none"
      style={{
        backgroundColor: 'var(--bg-color)',
        borderColor: 'var(--subtle-border-color)',
      }}
    >
      <div
        className="w-full px-[18px] md:px-[60px] flex items-center flex-wrap gap-1.5 text-[12px]"
        style={{ maxWidth: 'var(--editor-max-width, 860px)' }}
      >
        {/* Folder Picker Pill */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setFolderMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{
              borderColor: 'var(--subtle-border-color)',
              color: 'var(--muted-text-color)',
              backgroundColor: 'var(--side-bar-bg-color)',
            }}
            title="Move document to folder"
          >
            <Folder className="w-3 h-3 shrink-0" style={{ color: 'var(--accent-color)' }} />
            <span className="max-w-[140px] truncate font-medium">
              {doc.folder || 'Notes'}
            </span>
          </button>

          {folderMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setFolderMenuOpen(false)}
              />
              <div
                className="absolute left-0 top-[calc(100%+4px)] min-w-[180px] max-h-[240px] overflow-y-auto py-1 rounded-lg border z-40"
                style={{
                  backgroundColor: 'var(--panel-bg-color)',
                  borderColor: 'var(--border-color)',
                  boxShadow: 'var(--shadow-md)',
                }}
              >
                {folderOptions.map((folder) => {
                  const active = (doc.folder || 'Notes') === folder;
                  return (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => {
                        onMoveToFolder(folder);
                        setFolderMenuOpen(false);
                      }}
                      className="w-full px-3 py-1.5 text-left text-[12.5px] flex items-center gap-2 hover:bg-[var(--hover-bg)] cursor-pointer"
                      style={{
                        color: active ? 'var(--accent-color)' : 'var(--text-color)',
                        fontWeight: active ? 600 : 400,
                      }}
                    >
                      <Folder className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      <span className="truncate">{folder}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <span
          className="h-3.5 w-px mx-0.5"
          style={{ backgroundColor: 'var(--subtle-border-color)' }}
          aria-hidden="true"
        />

        {/* Attached Tags */}
        {(doc.tags ?? []).map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full text-[11.5px] font-medium"
            style={{
              backgroundColor: 'var(--active-item-bg)',
              color: 'var(--accent-color)',
            }}
          >
            <Hash className="w-2.5 h-2.5 opacity-75" />
            <span>{tag}</span>
            <button
              type="button"
              onClick={() => removeTag(tag)}
              className="p-0.5 rounded-full hover:bg-black/10 cursor-pointer"
              aria-label={`Remove tag ${tag}`}
            >
              <X className="w-2.5 h-2.5" />
            </button>
          </span>
        ))}

        {/* Add Tag Input / Trigger */}
        {addingTag ? (
          <div className="relative">
            <input
              ref={tagInputRef}
              type="text"
              autoFocus
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onBlur={() => {
                setTimeout(() => {
                  if (tagDraft.trim()) commitTag(tagDraft);
                  else setAddingTag(false);
                }, 120);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  commitTag(tagDraft);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setTagDraft('');
                  setAddingTag(false);
                } else if (
                  e.key === 'Backspace' &&
                  !tagDraft &&
                  (doc.tags ?? []).length > 0
                ) {
                  removeTag(doc.tags[doc.tags.length - 1]);
                }
              }}
              placeholder="tag…"
              className="w-28 px-2 py-0.5 rounded-full border outline-none text-[16px] md:text-[11.5px]"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--accent-color)',
                color: 'var(--text-color)',
              }}
              aria-label="Add tag"
            />
            {tagSuggestions.length > 0 && (
              <div
                className="absolute left-0 top-[calc(100%+4px)] min-w-[150px] py-1 rounded-lg border z-40"
                style={{
                  backgroundColor: 'var(--panel-bg-color)',
                  borderColor: 'var(--border-color)',
                  boxShadow: 'var(--shadow-md)',
                }}
              >
                {tagSuggestions.map((sug) => (
                  <button
                    key={sug}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      commitTag(sug);
                    }}
                    className="w-full px-2.5 py-1 text-left text-[12px] flex items-center gap-1.5 hover:bg-[var(--hover-bg)] cursor-pointer"
                    style={{ color: 'var(--text-color)' }}
                  >
                    <Hash className="w-3 h-3 opacity-60" />
                    <span className="truncate">{sug}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setAddingTag(true);
              setTimeout(() => tagInputRef.current?.focus(), 0);
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] border border-dashed transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{
              borderColor: 'var(--border-color)',
              color: 'var(--muted-text-color)',
            }}
          >
            <Plus className="w-3 h-3" />
            <span>Tag</span>
          </button>
        )}
      </div>
    </div>
  );
};
