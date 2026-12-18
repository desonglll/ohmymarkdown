import type {
  IBorderData,
  IBorderStyleData,
  ICellData,
  IColumnData,
  IRange,
  IRowData,
  IStyleData,
  IWorkbookData,
  IWorksheetData,
  LocaleType,
} from '@univerjs/presets';
import {
  BooleanNumber,
  BorderStyleTypes,
  CellValueType,
  HorizontalAlign,
  VerticalAlign,
  WrapStrategy,
} from '@univerjs/presets';
import { parseCsvText } from './xlsxAdapter';

// Excel 1900 epoch (including Excel's historical 1900 leap-year offset)
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const MS_PER_DAY = 86_400_000;

function dateToExcelSerial(date: Date): number {
  return (date.getTime() - EXCEL_EPOCH_MS) / MS_PER_DAY;
}

function argbToHex(argb?: string): string | undefined {
  if (!argb || typeof argb !== 'string') return undefined;
  const clean = argb.replace(/^#/, '').trim();
  if (clean.length === 8) {
    if (clean.slice(0, 2) === '00') return undefined;
    return `#${clean.slice(2).toUpperCase()}`;
  }
  if (clean.length === 6) {
    return `#${clean.toUpperCase()}`;
  }
  return undefined;
}

function hexToArgb(hex?: string): string | undefined {
  if (!hex || typeof hex !== 'string') return undefined;
  const clean = hex.replace(/^#/, '').trim();
  if (clean.length === 6) return `FF${clean.toUpperCase()}`;
  if (clean.length === 8) return clean.toUpperCase();
  if (clean.length === 3) {
    const expanded = clean
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
    return `FF${expanded}`;
  }
  // Support rgb(r, g, b)
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(hex.trim());
  if (rgbMatch) {
    const r = Math.min(255, Number.parseInt(rgbMatch[1], 10)).toString(16).padStart(2, '0');
    const g = Math.min(255, Number.parseInt(rgbMatch[2], 10)).toString(16).padStart(2, '0');
    const b = Math.min(255, Number.parseInt(rgbMatch[3], 10)).toString(16).padStart(2, '0');
    return `FF${(r + g + b).toUpperCase()}`;
  }
  return undefined;
}

function mapExcelBorderStyle(style?: string): BorderStyleTypes | undefined {
  switch (style) {
    case 'thin':
      return BorderStyleTypes.THIN;
    case 'medium':
      return BorderStyleTypes.MEDIUM;
    case 'thick':
      return BorderStyleTypes.THICK;
    case 'dotted':
      return BorderStyleTypes.DOTTED;
    case 'dashed':
      return BorderStyleTypes.DASHED;
    case 'double':
      return BorderStyleTypes.DOUBLE;
    case 'hair':
      return BorderStyleTypes.HAIR;
    case 'dashDot':
      return BorderStyleTypes.DASH_DOT;
    case 'mediumDashed':
      return BorderStyleTypes.MEDIUM_DASHED;
    default:
      return style ? BorderStyleTypes.THIN : undefined;
  }
}

function mapUniverBorderStyle(s?: BorderStyleTypes): 'thin' | 'medium' | 'thick' | 'dotted' | 'dashed' | 'double' | 'hair' | undefined {
  switch (s) {
    case BorderStyleTypes.THIN:
      return 'thin';
    case BorderStyleTypes.MEDIUM:
      return 'medium';
    case BorderStyleTypes.THICK:
      return 'thick';
    case BorderStyleTypes.DOTTED:
      return 'dotted';
    case BorderStyleTypes.DASHED:
    case BorderStyleTypes.MEDIUM_DASHED:
      return 'dashed';
    case BorderStyleTypes.DOUBLE:
      return 'double';
    case BorderStyleTypes.HAIR:
      return 'hair';
    default:
      return s !== undefined && s !== BorderStyleTypes.NONE ? 'thin' : undefined;
  }
}

function parseExcelRange(ref: string): IRange | null {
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
    startRow: Number.parseInt(m[2], 10) - 1,
    startColumn: colToIdx(m[1]),
    endRow: Number.parseInt(m[4], 10) - 1,
    endColumn: colToIdx(m[3]),
  };
}

/**
 * Converts a `.xlsx` or `.csv` ArrayBuffer into a Univer `IWorkbookData` snapshot
 * preserving multi-sheet tabs, formulas, styles, borders, merged cells, column widths,
 * row heights, number formats, and frozen panes.
 */
export async function excelBufferToUniverWorkbook(
  buffer: ArrayBuffer,
  format: 'xlsx' | 'csv',
  workbookName: string,
  locale: LocaleType
): Promise<Partial<IWorkbookData>> {
  const styles: Record<string, IStyleData> = {};
  const styleKeyToId = new Map<string, string>();
  let styleCounter = 1;

  const internStyle = (style: IStyleData): string | undefined => {
    if (Object.keys(style).length === 0) return undefined;
    const key = JSON.stringify(style);
    const existing = styleKeyToId.get(key);
    if (existing) return existing;
    const id = `s_${styleCounter++}`;
    styles[id] = style;
    styleKeyToId.set(key, id);
    return id;
  };

  if (format === 'csv') {
    const text = new TextDecoder('utf-8').decode(buffer);
    const rows = parseCsvText(text);
    const cellData: Record<number, Record<number, ICellData>> = {};
    let maxCols = 1;

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      maxCols = Math.max(maxCols, row.length);
      cellData[r] = {};
      for (let c = 0; c < row.length; c++) {
        const raw = row[c];
        if (raw === '') continue;
        if (raw.startsWith('=')) {
          cellData[r][c] = { f: raw };
        } else if (raw.trim() !== '' && Number.isFinite(Number(raw))) {
          cellData[r][c] = { v: Number(raw), t: CellValueType.NUMBER };
        } else {
          cellData[r][c] = { v: raw, t: CellValueType.STRING };
        }
      }
    }

    const sheetId = 'sheet-1';
    return {
      id: `wb-${Date.now()}`,
      name: workbookName,
      appVersion: '3.0.0-alpha',
      locale,
      styles,
      sheetOrder: [sheetId],
      sheets: {
        [sheetId]: {
          id: sheetId,
          name: 'Sheet1',
          rowCount: Math.max(200, rows.length + 50),
          columnCount: Math.max(26, maxCols + 10),
          cellData,
          mergeData: [],
          rowData: {},
          columnData: {},
        },
      },
    };
  }

  const ExcelJSMod = await import('exceljs');
  const ExcelJS = (ExcelJSMod as unknown as { default?: typeof import('exceljs') }).default ?? ExcelJSMod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer.slice(0));

  const sheetOrder: string[] = [];
  const sheets: Record<string, Partial<IWorksheetData>> = {};

  wb.worksheets.forEach((ws, idx) => {
    const sheetId = `sheet-${idx + 1}`;
    sheetOrder.push(sheetId);

    const cellData: Record<number, Record<number, ICellData>> = {};
    const rowData: Record<number, Partial<IRowData>> = {};
    const columnData: Record<number, Partial<IColumnData>> = {};

    const usedRows = Math.max(ws.rowCount || 0, 1);
    const usedCols = Math.max(ws.columnCount || 0, 1);

    // Column widths & hidden flags
    for (let c = 1; c <= usedCols; c++) {
      const col = ws.getColumn(c);
      const colInfo: Partial<IColumnData> = {};
      if (typeof col.width === 'number' && col.width > 0) {
        colInfo.w = Math.max(28, Math.round(col.width * 7.8));
      }
      if (col.hidden) {
        colInfo.hd = BooleanNumber.TRUE;
      }
      if (Object.keys(colInfo).length > 0) {
        columnData[c - 1] = colInfo;
      }
    }

    ws.eachRow({ includeEmpty: false }, (row, rowNum) => {
      const rIdx = rowNum - 1;
      const rInfo: Partial<IRowData> = {};
      if (typeof row.height === 'number' && row.height > 0) {
        rInfo.h = Math.max(16, Math.round(row.height * 1.333));
      }
      if (row.hidden) {
        rInfo.hd = BooleanNumber.TRUE;
      }
      if (Object.keys(rInfo).length > 0) {
        rowData[rIdx] = rInfo;
      }

      row.eachCell({ includeEmpty: true }, (cell, colNum) => {
        const cIdx = colNum - 1;
        // Skip secondary cells of merged regions if they carry no distinct style
        const isMergedSlave = cell.isMerged && cell.master !== cell;
        const uCell: ICellData = {};
        const style: IStyleData = {};

        if (!isMergedSlave && cell.value !== null && cell.value !== undefined) {
          const val = cell.value;
          if (typeof val === 'number') {
            uCell.v = val;
            uCell.t = CellValueType.NUMBER;
          } else if (typeof val === 'boolean') {
            uCell.v = val ? 1 : 0;
            uCell.t = CellValueType.BOOLEAN;
          } else if (typeof val === 'string') {
            uCell.v = val;
            uCell.t = CellValueType.STRING;
          } else if (val instanceof Date) {
            uCell.v = dateToExcelSerial(val);
            uCell.t = CellValueType.NUMBER;
            if (!cell.numFmt) {
              style.n = { pattern: 'yyyy-mm-dd' };
            }
          } else if (typeof val === 'object') {
            const obj = val as unknown as Record<string, unknown>;
            if (typeof obj.formula === 'string') {
              uCell.f = obj.formula.startsWith('=') ? obj.formula : `=${obj.formula}`;
              if (typeof obj.result === 'number') {
                uCell.v = obj.result;
                uCell.t = CellValueType.NUMBER;
              } else if (typeof obj.result === 'string') {
                uCell.v = obj.result;
                uCell.t = CellValueType.STRING;
              } else if (typeof obj.result === 'boolean') {
                uCell.v = obj.result ? 1 : 0;
                uCell.t = CellValueType.BOOLEAN;
              }
            } else if (Array.isArray(obj.richText)) {
              const joined = obj.richText
                .map((p) => (p && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : ''))
                .join('');
              uCell.v = joined;
              uCell.t = CellValueType.STRING;
            } else if (typeof obj.text === 'string') {
              uCell.v = obj.text;
              uCell.t = CellValueType.STRING;
            } else if (typeof obj.error === 'string') {
              uCell.v = obj.error;
              uCell.t = CellValueType.STRING;
            }
          }
        }

        // Map style properties
        const font = cell.font;
        if (font) {
          if (font.name) style.ff = font.name;
          if (typeof font.size === 'number') style.fs = font.size;
          if (font.bold) style.bl = BooleanNumber.TRUE;
          if (font.italic) style.it = BooleanNumber.TRUE;
          if (font.underline) style.ul = { s: BooleanNumber.TRUE };
          if (font.strike) style.st = { s: BooleanNumber.TRUE };
          const fgHex = argbToHex(font.color?.argb);
          if (fgHex) style.cl = { rgb: fgHex };
        }

        const fill = cell.fill as { type?: string; fgColor?: { argb?: string } } | undefined;
        if (fill && fill.type === 'pattern') {
          const bgHex = argbToHex(fill.fgColor?.argb);
          if (bgHex) style.bg = { rgb: bgHex };
        }

        const alignment = cell.alignment;
        if (alignment) {
          if (alignment.horizontal === 'left') style.ht = HorizontalAlign.LEFT;
          else if (alignment.horizontal === 'center') style.ht = HorizontalAlign.CENTER;
          else if (alignment.horizontal === 'right') style.ht = HorizontalAlign.RIGHT;
          else if (alignment.horizontal === 'justify') style.ht = HorizontalAlign.JUSTIFIED;

          if (alignment.vertical === 'top') style.vt = VerticalAlign.TOP;
          else if (alignment.vertical === 'middle') style.vt = VerticalAlign.MIDDLE;
          else if (alignment.vertical === 'bottom') style.vt = VerticalAlign.BOTTOM;

          if (alignment.wrapText) style.tb = WrapStrategy.WRAP;
        }

        if (cell.numFmt && typeof cell.numFmt === 'string') {
          style.n = { pattern: cell.numFmt };
        }

        const border = cell.border;
        if (border) {
          const bd: IBorderData = {};
          const mapSide = (side?: { style?: string; color?: { argb?: string } }): IBorderStyleData | undefined => {
            if (!side?.style) return undefined;
            const bs = mapExcelBorderStyle(side.style);
            if (bs === undefined) return undefined;
            return {
              s: bs,
              cl: { rgb: argbToHex(side.color?.argb) || '#000000' },
            };
          };
          const t = mapSide(border.top);
          const r = mapSide(border.right);
          const b = mapSide(border.bottom);
          const l = mapSide(border.left);
          if (t) bd.t = t;
          if (r) bd.r = r;
          if (b) bd.b = b;
          if (l) bd.l = l;
          if (Object.keys(bd).length > 0) style.bd = bd;
        }

        const styleId = internStyle(style);
        if (styleId) uCell.s = styleId;

        if (uCell.v !== undefined || uCell.f !== undefined || uCell.s !== undefined) {
          if (!cellData[rIdx]) cellData[rIdx] = {};
          cellData[rIdx][cIdx] = uCell;
        }
      });
    });

    // Merged ranges
    const mergeData: IRange[] = [];
    const rawMerges = (ws.model as { merges?: string[] })?.merges;
    if (Array.isArray(rawMerges)) {
      for (const ref of rawMerges) {
        const range = parseExcelRange(ref);
        if (range) mergeData.push(range);
      }
    }

    // Frozen panes
    const firstView = Array.isArray(ws.views) ? ws.views[0] : undefined;
    const freeze =
      firstView && firstView.state === 'frozen'
        ? {
            xSplit: firstView.xSplit || 0,
            ySplit: firstView.ySplit || 0,
            startRow: firstView.ySplit || 0,
            startColumn: firstView.xSplit || 0,
          }
        : { xSplit: 0, ySplit: 0, startRow: -1, startColumn: -1 };

    sheets[sheetId] = {
      id: sheetId,
      name: ws.name || `Sheet${idx + 1}`,
      hidden: ws.state === 'hidden' || ws.state === 'veryHidden' ? 1 : 0,
      rowCount: Math.max(200, usedRows + 50),
      columnCount: Math.max(26, usedCols + 10),
      freeze,
      mergeData,
      cellData,
      rowData,
      columnData,
      showGridlines:
        firstView && firstView.showGridLines === false ? BooleanNumber.FALSE : BooleanNumber.TRUE,
    };
  });

  if (sheetOrder.length === 0) {
    sheetOrder.push('sheet-1');
    sheets['sheet-1'] = {
      id: 'sheet-1',
      name: 'Sheet1',
      rowCount: 200,
      columnCount: 26,
      cellData: {},
      mergeData: [],
      rowData: {},
      columnData: {},
    };
  }

  return {
    id: `wb-${Date.now()}`,
    name: workbookName,
    appVersion: '3.0.0-alpha',
    locale,
    styles,
    sheetOrder,
    sheets,
  };
}

/**
 * Converts a Univer `IWorkbookData` snapshot back into a standards-compliant `.xlsx`
 * ArrayBuffer using ExcelJS (preserving formulas, styles, borders, merges, widths,
 * heights, frozen panes, and multi-sheet tabs).
 */
export async function univerWorkbookToExcelBuffer(
  snapshot: IWorkbookData
): Promise<ArrayBuffer> {
  const ExcelJSMod = await import('exceljs');
  const ExcelJS = (ExcelJSMod as unknown as { default?: typeof import('exceljs') }).default ?? ExcelJSMod;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'OhMyMarkdown';
  wb.modified = new Date();

  const workbookStyles = snapshot.styles || {};
  const sheetIds =
    Array.isArray(snapshot.sheetOrder) && snapshot.sheetOrder.length > 0
      ? snapshot.sheetOrder
      : Object.keys(snapshot.sheets || {});

  for (const sheetId of sheetIds) {
    const sheet = snapshot.sheets?.[sheetId];
    if (!sheet) continue;

    const ws = wb.addWorksheet(sheet.name || 'Sheet1', {
      state: sheet.hidden ? 'hidden' : 'visible',
      views: [
        {
          showGridLines: sheet.showGridlines !== BooleanNumber.FALSE,
          ...(sheet.freeze && (sheet.freeze.xSplit > 0 || sheet.freeze.ySplit > 0)
            ? {
                state: 'frozen' as const,
                xSplit: sheet.freeze.xSplit,
                ySplit: sheet.freeze.ySplit,
              }
            : {}),
        },
      ],
    });

    // Column widths & hidden flags
    if (sheet.columnData) {
      for (const [colKey, colInfo] of Object.entries(sheet.columnData)) {
        const colIdx = Number.parseInt(colKey, 10);
        if (!Number.isFinite(colIdx) || colIdx < 0 || !colInfo) continue;
        const col = ws.getColumn(colIdx + 1);
        if (typeof colInfo.w === 'number' && colInfo.w > 0) {
          col.width = Math.max(4, Number((colInfo.w / 7.8).toFixed(2)));
        }
        if (colInfo.hd === BooleanNumber.TRUE) {
          col.hidden = true;
        }
      }
    }

    // Row heights & hidden flags
    if (sheet.rowData) {
      for (const [rowKey, rowInfo] of Object.entries(sheet.rowData)) {
        const rowIdx = Number.parseInt(rowKey, 10);
        if (!Number.isFinite(rowIdx) || rowIdx < 0 || !rowInfo) continue;
        const row = ws.getRow(rowIdx + 1);
        const h = rowInfo.ah ?? rowInfo.h;
        if (typeof h === 'number' && h > 0) {
          row.height = Math.max(12, Number((h / 1.333).toFixed(1)));
        }
        if (rowInfo.hd === BooleanNumber.TRUE) {
          row.hidden = true;
        }
      }
    }

    // Cells
    if (sheet.cellData) {
      for (const [rowKey, rowCells] of Object.entries(sheet.cellData)) {
        const rIdx = Number.parseInt(rowKey, 10);
        if (!Number.isFinite(rIdx) || rIdx < 0 || !rowCells) continue;

        for (const [colKey, rawCellData] of Object.entries(rowCells)) {
          const cIdx = Number.parseInt(colKey, 10);
          if (!Number.isFinite(cIdx) || cIdx < 0 || !rawCellData) continue;
          const cellData = rawCellData as ICellData;

          const cell = ws.getCell(rIdx + 1, cIdx + 1);

          // Value / Formula / Rich-Text body
          if (typeof cellData.f === 'string' && cellData.f.trim()) {
            const cleanFormula = cellData.f.trim().replace(/^=/, '');
            const resultVal =
              cellData.t === CellValueType.BOOLEAN
                ? Boolean(cellData.v)
                : cellData.v ?? undefined;
            cell.value = {
              formula: cleanFormula,
              ...(resultVal !== undefined ? { result: resultVal } : {}),
            };
          } else if (cellData.p?.body?.dataStream) {
            // Univer rich text cell stores trailing "\r\n"
            const plain = cellData.p.body.dataStream.replace(/\r?\n$/, '');
            cell.value = plain;
          } else if (cellData.v !== null && cellData.v !== undefined) {
            if (cellData.t === CellValueType.BOOLEAN) {
              cell.value = Boolean(cellData.v);
            } else {
              cell.value = cellData.v;
            }
          }

          // Resolve style (inline object or workbook style id)
          const resolvedStyle = (
            typeof cellData.s === 'string'
              ? workbookStyles[cellData.s]
              : cellData.s
          ) as IStyleData | null | undefined;

          if (resolvedStyle) {
            // Font
            const font: Record<string, unknown> = {};
            if (resolvedStyle.ff) font.name = resolvedStyle.ff;
            if (typeof resolvedStyle.fs === 'number') font.size = resolvedStyle.fs;
            if (resolvedStyle.bl === BooleanNumber.TRUE) font.bold = true;
            if (resolvedStyle.it === BooleanNumber.TRUE) font.italic = true;
            if (resolvedStyle.ul?.s === BooleanNumber.TRUE) font.underline = true;
            if (resolvedStyle.st?.s === BooleanNumber.TRUE) font.strike = true;
            const fgArgb = hexToArgb(resolvedStyle.cl?.rgb ?? undefined);
            if (fgArgb) font.color = { argb: fgArgb };
            if (Object.keys(font).length > 0) {
              cell.font = font;
            }

            // Fill background
            const bgArgb = hexToArgb(resolvedStyle.bg?.rgb ?? undefined);
            if (bgArgb) {
              cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: bgArgb },
              };
            }

            // Alignment
            const align: Record<string, unknown> = {};
            if (resolvedStyle.ht === HorizontalAlign.LEFT) align.horizontal = 'left';
            else if (resolvedStyle.ht === HorizontalAlign.CENTER) align.horizontal = 'center';
            else if (resolvedStyle.ht === HorizontalAlign.RIGHT) align.horizontal = 'right';
            else if (resolvedStyle.ht === HorizontalAlign.JUSTIFIED) align.horizontal = 'justify';

            if (resolvedStyle.vt === VerticalAlign.TOP) align.vertical = 'top';
            else if (resolvedStyle.vt === VerticalAlign.MIDDLE) align.vertical = 'middle';
            else if (resolvedStyle.vt === VerticalAlign.BOTTOM) align.vertical = 'bottom';

            if (resolvedStyle.tb === WrapStrategy.WRAP) align.wrapText = true;
            if (Object.keys(align).length > 0) {
              cell.alignment = align;
            }

            // Number format
            if (resolvedStyle.n?.pattern) {
              cell.numFmt = resolvedStyle.n.pattern;
            }

            // Borders
            if (resolvedStyle.bd) {
              const border: Record<string, unknown> = {};
              const convertBorder = (side?: IBorderStyleData | null | void) => {
                if (!side) return undefined;
                const bStyle = mapUniverBorderStyle(side.s);
                if (!bStyle) return undefined;
                const argb = hexToArgb(side.cl?.rgb ?? undefined);
                return {
                  style: bStyle,
                  ...(argb ? { color: { argb } } : {}),
                };
              };
              const t = convertBorder(resolvedStyle.bd.t);
              const r = convertBorder(resolvedStyle.bd.r);
              const b = convertBorder(resolvedStyle.bd.b);
              const l = convertBorder(resolvedStyle.bd.l);
              if (t) border.top = t;
              if (r) border.right = r;
              if (b) border.bottom = b;
              if (l) border.left = l;
              if (Object.keys(border).length > 0) {
                cell.border = border;
              }
            }
          }
        }
      }
    }

    // Merged ranges
    if (Array.isArray(sheet.mergeData)) {
      for (const m of sheet.mergeData) {
        try {
          ws.mergeCells(m.startRow + 1, m.startColumn + 1, m.endRow + 1, m.endColumn + 1);
        } catch {
          // Ignore overlapping/duplicate merge ranges cleanly
        }
      }
    }
  }

  const out = await wb.xlsx.writeBuffer();
  return new Uint8Array(out as ArrayBuffer).slice().buffer;
}
