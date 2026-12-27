import { GROUPS, lineName } from './labels.ts';
import type { Data, Txn } from './types.ts';

/* A real Excel file. A list with commas lands in one column on a computer that is set to South Africa, where the
   comma is for the cents. And what someone typed is always text in here, never a formula. */

export const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Every payment, the oldest first. */
export function spreadsheet(txns: Txn[], data: Pick<Data, 'lines' | 'members'>): Uint8Array<ArrayBuffer> {
  const lines = new Map(data.lines.map((l) => [l.id, l]));
  const groups = new Map(GROUPS.map((g) => [g.id, g.name]));
  const rows = [...txns]
    .sort((a, b) => a.on_date.localeCompare(b.on_date))
    .map((t) => {
      const line = t.line_id ? lines.get(t.line_id) : undefined;
      return [day(t.on_date), text(t.account), text(t.what), amount(t.amount), text(line ? lineName(line, data) : ''), text(line ? groups.get(line.grp)! : ''), text(t.confirmed ? 'yes' : 'no')];
    });
  const heads = ['Date', 'Account', 'Name', 'Amount', 'Category', 'Part of the budget', 'On a statement'].map((h) => text(h, BOLD));
  const widths = [12, 12, 40, 13, 32, 20, 16];
  const sheet = `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${[heads, ...rows].map((cells, r) => `<row r="${r + 1}">${cells.map((cell, c) => cell(`${'ABCDEFG'[c]}${r + 1}`)).join('')}</row>`).join('\n')}</sheetData>
<autoFilter ref="A1:G${rows.length + 1}"/>`;
  const xf = (more: string) => `<xf fillId="0" borderId="0" xfId="0" ${more}/>`;
  return zip({
    '[Content_Types].xml': `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[['workbook', 'sheet.main'], ['worksheets/sheet1', 'worksheet'], ['styles', 'styles']].map(([part, type]) => `<Override PartName="/xl/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`).join('')}</Types>`,
    '_rels/.rels': links(['officeDocument', 'xl/workbook.xml']),
    'xl/_rels/workbook.xml.rels': links(['worksheet', 'worksheets/sheet1.xml'], ['styles', 'styles.xml']),
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}/relationships"><bookViews><workbookView/></bookViews><sheets><sheet name="Payments" sheetId="1" r:id="r1"/></sheets></workbook>`,
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4">${xf('numFmtId="0" fontId="0"')}${xf('numFmtId="0" fontId="1" applyFont="1"')}${xf('numFmtId="14" fontId="0" applyNumberFormat="1"')}${xf('numFmtId="4" fontId="0" applyNumberFormat="1"')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${MAIN}">${sheet}</worksheet>`,
  });
}

/* ---------- the parts of an Excel file ---------- */

const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const links = (...list: [type: string, target: string][]) => `<Relationships xmlns="${PACKAGE}/relationships">${list.map(([type, target], i) => `<Relationship Id="r${i + 1}" Type="${OFFICE}/relationships/${type}" Target="${target}"/>`).join('')}</Relationships>`;

/** The places of these in the list of styles above. */
const [BOLD, DATE, MONEY] = [1, 2, 3];
type Cell = (at: string) => string;
const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
/** Without the few characters that make the whole file unreadable. */
const plain = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (c) => ENTITIES[c]);
const text = (value: string, style = 0): Cell => (at) => `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${plain(value)}</t></is></c>`;
const number = (value: number, style: number): Cell => (at) => `<c r="${at}" s="${style}"><v>${value}</v></c>`;
const amount = (value: number) => number(value, MONEY);
/** Excel counts the days from the end of 1899. */
const day = (date: string) => number((Date.parse(date) - Date.UTC(1899, 11, 30)) / 86_400_000, DATE);

/* ---------- a zip file, without making anything smaller ---------- */

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function checksum(bytes: Uint8Array): number {
  let sum = ~0;
  for (const b of bytes) sum = TABLE[(sum ^ b) & 255] ^ (sum >>> 8);
  return ~sum >>> 0;
}

/** Numbers of two or four bytes, the lowest byte first. */
const numbers = (...list: [size: 2 | 4, value: number][]) => Uint8Array.from(list.flatMap(([size, value]) => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255)));
const lengthOf = (parts: Uint8Array[]): number => parts.reduce((sum, p) => sum + p.length, 0);
function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const whole = new Uint8Array(lengthOf(parts));
  let at = 0;
  for (const p of parts) {
    whole.set(p, at);
    at += p.length;
  }
  return whole;
}

function zip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const utf8 = new TextEncoder();
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  for (const [file, content] of Object.entries(files)) {
    const name = utf8.encode(file);
    const body = utf8.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${content}`);
    // Version, names in UTF-8, not made smaller, midnight, 1 January 1980, checksum, both sizes, and the lengths of name and extras.
    const about: [2 | 4, number][] = [[2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0x21], [4, checksum(body)], [4, body.length], [4, body.length], [2, name.length], [2, 0]];
    index.push(numbers([4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, lengthOf(parts)]), name);
    parts.push(numbers([4, 0x04034b50], ...about), name, body);
  }
  const count = Object.keys(files).length;
  return join([...parts, ...index, numbers([4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count], [4, lengthOf(index)], [4, lengthOf(parts)], [2, 0])]);
}
