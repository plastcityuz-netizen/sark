/**
 * Report exporters: one `ReportData` → Excel (.xlsx), PDF and CSV.
 */
import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ReportData } from './report-data';

function cell(value: unknown, format?: string): string | number {
  if (value === null || value === undefined) return '';
  if (format === 'money' || format === 'number' || format === 'percent') {
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : String(value);
  }
  if (format === 'date') return String(value).split('-').reverse().join('.');
  return String(value);
}

/** jsPDF's built-in Helvetica covers Latin-1 only: normalise Uzbek apostrophes and dashes. */
const pdfSafe = (s: string): string =>
  s
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[−–]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');

const money = (n: number): string => `${n.toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} so'm`;

export async function toXlsx(report: ReportData, companyName: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BALANS AI';
  wb.created = new Date();
  const ws = wb.addWorksheet(report.title.slice(0, 30));

  const title = ws.addRow([report.title]);
  title.font = { bold: true, size: 14 };
  const sub = ws.addRow([companyName, report.subtitle]);
  sub.font = { italic: true, color: { argb: 'FF64748B' } };
  ws.addRow([]);

  const header = ws.addRow(report.columns.map((c) => c.label));
  header.font = { bold: true };
  header.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    c.border = { bottom: { style: 'thin', color: { argb: 'FF94A3B8' } } };
  });

  for (const row of report.rows) {
    const r = ws.addRow(report.columns.map((c) => cell(row[c.key], c.format)));
    if (row.bold) r.font = { bold: true };
  }
  if (report.totals) {
    const r = ws.addRow(report.columns.map((c) => cell(report.totals?.[c.key], c.format)));
    r.font = { bold: true };
    r.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      c.border = { top: { style: 'thin', color: { argb: 'FF94A3B8' } } };
    });
  }

  report.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.width ?? 16;
    if (c.align === 'right') col.alignment = { horizontal: 'right' };
  });
  ws.getColumn(1).alignment = { horizontal: 'left' };
  ws.eachRow((row) => {
    row.eachCell((c) => {
      if (typeof c.value === 'number') c.numFmt = '#,##0.00';
    });
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export function toCsv(report: ReportData, companyName: string): Buffer {
  const esc = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: string[] = [];
  lines.push(esc(report.title));
  lines.push(`${esc(companyName)};${esc(report.subtitle)}`);
  lines.push('');
  lines.push(report.columns.map((c) => esc(c.label)).join(';'));
  for (const row of report.rows) {
    lines.push(report.columns.map((c) => esc(cell(row[c.key], c.format === 'money' ? 'text' : c.format))).join(';'));
  }
  if (report.totals) lines.push(report.columns.map((c) => esc(cell(report.totals?.[c.key], c.format === 'money' ? 'text' : c.format))).join(';'));
  // UTF-8 BOM so Excel opens Uzbek text correctly
  return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
}

export function toPdf(report: ReportData, companyName: string): Buffer {
  const landscape = report.columns.length > 5;
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(pdfSafe(report.title), 40, 44);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(pdfSafe(`${companyName}  |  ${report.subtitle}`), 40, 60);
  doc.setTextColor(15, 23, 42);

  const fmt = (v: unknown, format?: string): string => {
    if (v === null || v === undefined) return '';
    if (format === 'money') return money(Number(v) || 0);
    if (format === 'number' || format === 'percent') return (Number(v) || 0).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
    if (format === 'date') return String(v).split('-').reverse().join('.');
    return String(v);
  };

  const body = report.rows.map((row) => report.columns.map((c) => pdfSafe(fmt(row[c.key], c.format))));
  if (report.totals) body.push(report.columns.map((c) => pdfSafe(fmt(report.totals?.[c.key], c.format))));

  autoTable(doc, {
    startY: 74,
    head: [report.columns.map((c) => pdfSafe(c.label))],
    body,
    styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 3, overflow: 'linebreak' },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: Object.fromEntries(
      report.columns.map((c, i) => [i, { halign: c.align ?? 'left', cellWidth: c.width ? c.width * 1.05 : 'auto' }]),
    ),
    didParseCell: (hook) => {
      const row = report.rows[hook.row.index];
      if (hook.section === 'body' && (row?.bold || hook.row.index === body.length - 1) && report.totals) {
        hook.cell.styles.fontStyle = 'bold';
        if (hook.row.index === body.length - 1) hook.cell.styles.fillColor = [226, 232, 240];
      }
    },
    margin: { left: 40, right: 40 },
    tableWidth: pageWidth - 80,
  });

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text(pdfSafe(`BALANS AI  |  ${new Date().toISOString().slice(0, 10)}  |  ${i}/${pageCount}`), 40, doc.internal.pageSize.getHeight() - 20);
  }

  const out = doc.output('arraybuffer');
  return Buffer.from(out);
}
