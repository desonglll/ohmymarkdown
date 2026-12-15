import React, { useEffect, useState } from 'react';
import { Table } from '@phosphor-icons/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@/components/ui';
import { useI18n } from '../i18n';

export interface TableInsertModalProps {
  open: boolean;
  onClose: () => void;
  onInsert: (rows: number, cols: number) => void;
}

const GRID_MAX = 8;

export const TableInsertModal: React.FC<TableInsertModalProps> = ({
  open,
  onClose,
  onInsert,
}) => {
  const { locale, t } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [hoverPos, setHoverPos] = useState<{ r: number; c: number } | null>(
    null
  );

  useEffect(() => {
    if (!open) return;
    setRows(3);
    setCols(3);
    setHoverPos(null);
  }, [open]);

  const displayRows = hoverPos?.r ?? rows;
  const displayCols = hoverPos?.c ?? cols;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const safeRows = Math.min(50, Math.max(1, Math.floor(rows || 2)));
    const safeCols = Math.min(12, Math.max(1, Math.floor(cols || 2)));
    onInsert(safeRows, safeCols);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        className="max-w-[356px]"
        showCloseButton
        closeLabel={pick(
          '关闭插入表格对话框',
          'Close insert table modal',
          'テーブル挿入ダイアログを閉じる'
        )}
      >
        <DialogHeader className="flex-col items-start gap-0.5 pr-10">
          <DialogTitle className="flex items-center gap-2">
            <Table
              className="w-4 h-4 shrink-0"
              weight="duotone"
              style={{ color: 'var(--accent-color)' }}
            />
            <span>{t('modals.insertTableTitle')}</span>
          </DialogTitle>
          <DialogDescription>
            {pick(
              '悬停网格快速插入，或输入自定义行列数',
              'Hover the grid to quick-insert or enter custom dimensions',
              'グリッドまたは数値入力でサイズを指定'
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col">
          <div className="p-4 space-y-4">
            {/* Interactive 8x8 Hover Grid */}
            <div>
              <div className="flex items-center justify-between mb-2 text-[12px]">
                <span style={{ color: 'var(--muted-text-color)' }}>
                  {pick(
                    '在网格中选择尺寸',
                    'Pick size on grid',
                    'グリッドでサイズを選択'
                  )}
                </span>
                <span
                  className="font-mono font-semibold px-1.5 py-0.5 rounded tabular-nums"
                  style={{
                    backgroundColor: 'var(--active-item-bg)',
                    color: 'var(--accent-color)',
                  }}
                >
                  {displayRows} × {displayCols}
                </span>
              </div>

              <div
                className="grid gap-1 p-2 rounded-lg border mx-auto w-fit"
                style={{
                  gridTemplateColumns: `repeat(${GRID_MAX}, 24px)`,
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--subtle-border-color)',
                }}
                onMouseLeave={() => setHoverPos(null)}
              >
                {Array.from({ length: GRID_MAX }, (_, rIdx) =>
                  Array.from({ length: GRID_MAX }, (_, cIdx) => {
                    const r = rIdx + 1;
                    const c = cIdx + 1;
                    const active = r <= displayRows && c <= displayCols;
                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        onMouseEnter={() => {
                          setHoverPos({ r, c });
                          setRows(r);
                          setCols(c);
                        }}
                        onClick={() => {
                          onInsert(r, c);
                          onClose();
                        }}
                        className="w-6 h-6 rounded-[4px] border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/50"
                        style={{
                          backgroundColor: active
                            ? 'var(--active-item-bg)'
                            : 'transparent',
                          borderColor: active
                            ? 'var(--accent-color)'
                            : 'var(--border-color)',
                        }}
                        aria-label={pick(
                          `插入 ${r} 行 ${c} 列表格`,
                          `Insert ${r} by ${c} table`,
                          `${r}行×${c}列のテーブルを挿入`
                        )}
                      />
                    );
                  })
                )}
              </div>
            </div>

            {/* Numeric Dimensions */}
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[12px]">
                <span
                  className="block mb-1 font-medium"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {pick(
                    '行数（含表头）',
                    'Rows (incl. header)',
                    '行数（見出し含む）'
                  )}
                </span>
                <Input
                  type="number"
                  min={1}
                  max={50}
                  value={rows}
                  onChange={(e) =>
                    setRows(
                      Math.min(50, Math.max(1, Number(e.target.value) || 1))
                    )
                  }
                  className="font-mono text-[13px] tabular-nums"
                />
              </label>

              <label className="block text-[12px]">
                <span
                  className="block mb-1 font-medium"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {t('modals.cols')}
                </span>
                <Input
                  type="number"
                  min={1}
                  max={12}
                  value={cols}
                  onChange={(e) =>
                    setCols(
                      Math.min(12, Math.max(1, Number(e.target.value) || 1))
                    )
                  }
                  className="font-mono text-[13px] tabular-nums"
                />
              </label>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" size="md" onClick={onClose}>
              {t('modals.cancel')}
            </Button>
            <Button type="submit" variant="primary" size="md">
              {t('modals.insertTableTitle')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
