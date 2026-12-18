export interface PreviewCell {
  text: string;
  isNumber: boolean;
  bold?: boolean;
  italic?: boolean;
  align?: 'left' | 'center' | 'right';
  bg?: string;
  fg?: string;
  rowSpan?: number;
  colSpan?: number;
  hiddenByMerge?: boolean;
}

export interface ParsedPreviewSheet {
  name: string;
  totalRows: number;
  totalCols: number;
  truncatedRows: boolean;
  truncatedCols: boolean;
  colWidths: number[];
  grid: PreviewCell[][];
}

export interface ExcelPreviewHandle {
  sheetCount: number;
  activeSheetName: string;
  destroy: () => void;
}

const MAX_PREVIEW_ROWS = 150;
const MAX_PREVIEW_COLS = 40;

export function columnIndexToLetters(col0: number): string {
  let n = col0 + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, embedded newlines,
 * escaped quotes (`""`), and UTF-8 BOM stripping.
 */
export function parseCsvText(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop single trailing completely empty row caused by final newline
  while (rows.length > 1 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') {
    rows.pop();
  }
  return rows;
}

function argbToCssHex(argb?: string): string | undefined {
  if (!argb || typeof argb !== 'string') return undefined;
  const clean = argb.replace(/^#/, '').trim();
  if (clean.length === 8) {
    // AARRGGBB -> #RRGGBB (ignore fully transparent 00xxxxxx)
    if (clean.slice(0, 2) === '00') return undefined;
    return `#${clean.slice(2)}`;
  }
  if (clean.length === 6) {
    return `#${clean}`;
  }
  return undefined;
}

function formatCellDisplayValue(rawValue: unknown): { text: string; isNumber: boolean } {
  if (rawValue === null || rawValue === undefined) {
    return { text: '', isNumber: false };
  }
  if (typeof rawValue === 'number') {
    return { text: Number.isFinite(rawValue) ? String(rawValue) : '', isNumber: true };
  }
  if (typeof rawValue === 'boolean') {
    return { text: rawValue ? 'TRUE' : 'FALSE', isNumber: false };
  }
  if (rawValue instanceof Date) {
    const y = rawValue.getFullYear();
    const m = String(rawValue.getMonth() + 1).padStart(2, '0');
    const d = String(rawValue.getDate()).padStart(2, '0');
    return { text: `${y}-${m}-${d}`, isNumber: false };
  }
  if (typeof rawValue === 'object') {
    const obj = rawValue as Record<string, unknown>;
    // Formula cell: prefer cached result
    if ('formula' in obj || 'sharedFormula' in obj) {
      if (obj.result !== undefined && obj.result !== null) {
        return formatCellDisplayValue(obj.result);
      }
      if (typeof obj.formula === 'string') {
        return { text: `=${obj.formula}`, isNumber: false };
      }
      return { text: '', isNumber: false };
    }
    // Rich text cell
    if (Array.isArray(obj.richText)) {
      const joined = obj.richText
        .map((part) => (part && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
        .join('');
      return { text: joined, isNumber: false };
    }
    // Hyperlink cell
    if (typeof obj.text === 'string') {
      return { text: obj.text, isNumber: false };
    }
    if (typeof obj.error === 'string') {
      return { text: obj.error, isNumber: false };
    }
  }
  return { text: String(rawValue), isNumber: false };
}

function parseExcelRangeRef(ref: string): { top: number; left: number; bottom: number; right: number } | null {
  const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(ref.trim());
  if (!m) return null;
  const colToIdx = (letters: string) => {
    let n = 0;
    const up = letters.toUpperCase();
    for (let i = 0; i < up.length; i++) {
      n = n * 26 + (up.charCodeAt(i) - 64);
    }
    return n - 1;
  };
  return {
    left: colToIdx(m[1]),
    top: Number.parseInt(m[2], 10) - 1,
    right: colToIdx(m[3]),
    bottom: Number.parseInt(m[4], 10) - 1,
  };
}

export async function parseExcelForPreview(
  buffer: ArrayBuffer,
  format: 'xlsx' | 'csv'
): Promise<ParsedPreviewSheet[]> {
  if (format === 'csv') {
    const text = new TextDecoder('utf-8').decode(buffer);
    const rows = parseCsvText(text);
    const totalRows = rows.length;
    const totalCols = rows.reduce((max, r) => Math.max(max, r.length), 0);
    const previewRows = Math.min(totalRows, MAX_PREVIEW_ROWS);
    const previewCols = Math.min(Math.max(1, totalCols), MAX_PREVIEW_COLS);
    const grid: PreviewCell[][] = [];
    for (let r = 0; r < previewRows; r++) {
      const line = rows[r] || [];
      const rowCells: PreviewCell[] = [];
      for (let c = 0; c < previewCols; c++) {
        const val = line[c] ?? '';
        const isNum = val.trim() !== '' && Number.isFinite(Number(val));
        rowCells.push({
          text: val,
          isNumber: isNum,
          bold: r === 0,
        });
      }
      grid.push(rowCells);
    }
    return [
      {
        name: 'CSV',
        totalRows,
        totalCols,
        truncatedRows: totalRows > MAX_PREVIEW_ROWS,
        truncatedCols: totalCols > MAX_PREVIEW_COLS,
        colWidths: Array.from({ length: previewCols }, () => 116),
        grid,
      },
    ];
  }

  const ExcelJSMod = await import('exceljs');
  const ExcelJS = (ExcelJSMod as unknown as { default?: typeof import('exceljs') }).default ?? ExcelJSMod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer.slice(0));

  const sheets: ParsedPreviewSheet[] = [];

  for (const ws of wb.worksheets) {
    const totalRows = Math.max(1, ws.rowCount || 0);
    const totalCols = Math.max(1, ws.columnCount || 0);
    const previewRows = Math.min(totalRows, MAX_PREVIEW_ROWS);
    const previewCols = Math.min(totalCols, MAX_PREVIEW_COLS);

    const colWidths: number[] = [];
    for (let c = 1; c <= previewCols; c++) {
      const col = ws.getColumn(c);
      const rawW = typeof col?.width === 'number' && col.width > 0 ? col.width : 13;
      colWidths.push(Math.max(64, Math.min(280, Math.round(rawW * 8.2))));
    }

    const grid: PreviewCell[][] = Array.from({ length: previewRows }, () =>
      Array.from({ length: previewCols }, () => ({ text: '', isNumber: false }))
    );

    for (let r = 1; r <= previewRows; r++) {
      const row = ws.getRow(r);
      for (let c = 1; c <= previewCols; c++) {
        const cell = row.getCell(c);
        const { text, isNumber } = formatCellDisplayValue(cell.value);
        const font = cell.font;
        const align = cell.alignment?.horizontal;
        const fill = cell.fill as { type?: string; fgColor?: { argb?: string } } | undefined;
        const bg =
          fill && fill.type === 'pattern' ? argbToCssHex(fill.fgColor?.argb) : undefined;
        const fg = argbToCssHex(font?.color?.argb);

        grid[r - 1][c - 1] = {
          text,
          isNumber,
          bold: Boolean(font?.bold),
          italic: Boolean(font?.italic),
          align:
            align === 'center' || align === 'right' || align === 'left'
              ? align
              : undefined,
          bg,
          fg,
        };
      }
    }

    // Apply merged cells cleanly within preview bounds
    const merges: string[] = Array.isArray((ws.model as { merges?: string[] })?.merges)
      ? (ws.model as { merges: string[] }).merges
      : [];
    for (const ref of merges) {
      const range = parseExcelRangeRef(ref);
      if (!range) continue;
      if (range.top >= previewRows || range.left >= previewCols) continue;
      const clampedBottom = Math.min(range.bottom, previewRows - 1);
      const clampedRight = Math.min(range.right, previewCols - 1);
      const rowSpan = clampedBottom - range.top + 1;
      const colSpan = clampedRight - range.left + 1;
      if (rowSpan <= 1 && colSpan <= 1) continue;

      grid[range.top][range.left].rowSpan = rowSpan;
      grid[range.top][range.left].colSpan = colSpan;
      for (let rr = range.top; rr <= clampedBottom; rr++) {
        for (let cc = range.left; cc <= clampedRight; cc++) {
          if (rr === range.top && cc === range.left) continue;
          grid[rr][cc].hiddenByMerge = true;
        }
      }
    }

    sheets.push({
      name: ws.name || `Sheet${sheets.length + 1}`,
      totalRows: ws.rowCount || 0,
      totalCols: ws.columnCount || 0,
      truncatedRows: (ws.rowCount || 0) > MAX_PREVIEW_ROWS,
      truncatedCols: (ws.columnCount || 0) > MAX_PREVIEW_COLS,
      colWidths,
      grid,
    });
  }

  return sheets;
}

/**
 * Renders an interactive, multi-sheet lightweight spreadsheet preview inside `container`.
 * Uses zero Univer bundle weight — full formula/editing happens when the user opens Studio.
 */
export async function mountExcelPreviewer(
  container: HTMLElement,
  buffer: ArrayBuffer,
  format: 'xlsx' | 'csv'
): Promise<ExcelPreviewHandle> {
  const sheets = await parseExcelForPreview(buffer, format);
  container.innerHTML = '';

  const shell = document.createElement('div');
  shell.className = 'cm-md-xlsx-shell';

  const scrollWrap = document.createElement('div');
  scrollWrap.className = 'cm-md-xlsx-scroll';

  const tabsBar = document.createElement('div');
  tabsBar.className = 'cm-md-xlsx-tabs';

  const metaNote = document.createElement('span');
  metaNote.className = 'cm-md-xlsx-meta-note';

  shell.appendChild(scrollWrap);
  shell.appendChild(tabsBar);
  container.appendChild(shell);

  let activeIdx = 0;

  const renderActiveSheet = () => {
    const sheet = sheets[activeIdx];
    scrollWrap.innerHTML = '';
    if (!sheet || sheet.grid.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cm-md-office-empty-sheet';
      empty.textContent = '当前工作表为空 · 点击右上角「在线编辑」录入数据或公式';
      scrollWrap.appendChild(empty);
      metaNote.textContent = '0 行 × 0 列';
      return;
    }

    const table = document.createElement('table');
    table.className = 'cm-md-xlsx-table';

    // Column header (A, B, C...)
    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    const cornerTh = document.createElement('th');
    cornerTh.className = 'cm-md-xlsx-corner';
    headTr.appendChild(cornerTh);

    const colCount = sheet.grid[0]?.length ?? 0;
    for (let c = 0; c < colCount; c++) {
      const th = document.createElement('th');
      th.className = 'cm-md-xlsx-col-head';
      th.textContent = columnIndexToLetters(c);
      th.style.minWidth = `${sheet.colWidths[c] ?? 100}px`;
      headTr.appendChild(th);
    }
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (let r = 0; r < sheet.grid.length; r++) {
      const tr = document.createElement('tr');
      const rowHead = document.createElement('th');
      rowHead.className = 'cm-md-xlsx-row-head';
      rowHead.textContent = String(r + 1);
      tr.appendChild(rowHead);

      const row = sheet.grid[r];
      for (let c = 0; c < row.length; c++) {
        const cell = row[c];
        if (cell.hiddenByMerge) continue;
        const td = document.createElement('td');
        td.className = 'cm-md-xlsx-cell';
        if (cell.rowSpan && cell.rowSpan > 1) td.rowSpan = cell.rowSpan;
        if (cell.colSpan && cell.colSpan > 1) td.colSpan = cell.colSpan;
        td.textContent = cell.text;

        if (cell.bold) td.style.fontWeight = '600';
        if (cell.italic) td.style.fontStyle = 'italic';
        if (cell.align) {
          td.style.textAlign = cell.align;
        } else if (cell.isNumber) {
          td.style.textAlign = 'right';
          td.style.fontVariantNumeric = 'tabular-nums';
        }
        if (cell.bg) td.style.backgroundColor = cell.bg;
        if (cell.fg) td.style.color = cell.fg;

        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    scrollWrap.appendChild(table);

    const truncInfo =
      sheet.truncatedRows || sheet.truncatedCols
        ? `（预览前 ${sheet.grid.length} 行 × ${colCount} 列）`
        : '';
    metaNote.textContent = `${sheet.totalRows} 行 × ${sheet.totalCols} 列${truncInfo}`;
  };

  const renderTabs = () => {
    tabsBar.innerHTML = '';
    const tabList = document.createElement('div');
    tabList.className = 'cm-md-xlsx-tab-list';
    sheets.forEach((sheet, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cm-md-xlsx-tab${idx === activeIdx ? ' is-active' : ''}`;
      btn.textContent = sheet.name;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        activeIdx = idx;
        renderTabs();
        renderActiveSheet();
      });
      tabList.appendChild(btn);
    });
    tabsBar.appendChild(tabList);
    tabsBar.appendChild(metaNote);
  };

  renderTabs();
  renderActiveSheet();

  let destroyed = false;
  return {
    sheetCount: sheets.length,
    activeSheetName: sheets[0]?.name || 'Sheet1',
    destroy() {
      if (destroyed) return;
      destroyed = true;
      container.innerHTML = '';
    },
  };
}
