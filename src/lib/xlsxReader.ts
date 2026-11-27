/**
 * Minimal, dependency-free spreadsheet reader for biometric exports.
 * Supports .xlsx (zip + XML, unzipped with the browser's DecompressionStream), .csv,
 * and the legacy .xls family via xlsReader (BIFF8, HTML table, SpreadsheetML 2003).
 * Cell values come back as string | number | null; formatting/styles are ignored.
 */
import { readBiff8, readHtmlTables, readSpreadsheetMl } from './xlsReader';

export type CellValue = string | number | null;
export type SheetRows = CellValue[][];
export type ParsedSheet = { name: string; rows: SheetRows };

/* ---------------- zip ---------------- */

type ZipEntry = { name: string; method: number; compSize: number; localOffset: number };

function readZipEntries(buf: ArrayBuffer): Map<string, ZipEntry> {
  const dv = new DataView(buf);
  let eocd = -1;
  const minPos = Math.max(0, buf.byteLength - 22 - 0xffff);
  for (let i = buf.byteLength - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a valid .xlsx file (zip directory not found)');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, ZipEntry>();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOffset = dv.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    out.set(name, { name, method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function readZipText(buf: ArrayBuffer, entry: ZipEntry): Promise<string> {
  const dv = new DataView(buf);
  const p = entry.localOffset;
  if (dv.getUint32(p, true) !== 0x04034b50) throw new Error(`Corrupt zip entry: ${entry.name}`);
  const nameLen = dv.getUint16(p + 26, true);
  const extraLen = dv.getUint16(p + 28, true);
  const data = new Uint8Array(buf, p + 30 + nameLen + extraLen, entry.compSize);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method !== 8) throw new Error(`Unsupported zip compression (${entry.method})`);
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

/* ---------------- xml helpers ---------------- */

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, ent: string) => {
    if (ent === 'amp') return '&';
    if (ent === 'lt') return '<';
    if (ent === 'gt') return '>';
    if (ent === 'quot') return '"';
    if (ent === 'apos') return "'";
    const code = ent[1] === 'x' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : '';
  });
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1]) : null;
}

/** Concatenate every <t>…</t> (optionally namespace-prefixed) inside a fragment. */
function allText(fragment: string): string {
  let s = '';
  const re = /<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fragment))) s += decodeXml(m[1]);
  return s;
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/* ---------------- xlsx ---------------- */

export async function readXlsx(buf: ArrayBuffer): Promise<ParsedSheet[]> {
  const entries = readZipEntries(buf);
  const get = async (path: string) => {
    const e = entries.get(path);
    return e ? readZipText(buf, e) : null;
  };

  const shared: string[] = [];
  const sst = await get('xl/sharedStrings.xml');
  if (sst) {
    const re = /<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sst))) shared.push(allText(m[1]));
  }

  // Sheet order + names from workbook.xml, file paths from its rels.
  const wb = (await get('xl/workbook.xml')) ?? '';
  const rels = (await get('xl/_rels/workbook.xml.rels')) ?? '';
  const relTarget = new Map<string, string>();
  for (const m of rels.matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    const target = attr(m[0], 'Target');
    if (id && target) relTarget.set(id, target);
  }
  const sheets: { name: string; path: string }[] = [];
  for (const m of wb.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name') ?? `Sheet${sheets.length + 1}`;
    const rid = attr(m[0], 'r:id');
    const target = rid ? relTarget.get(rid) : undefined;
    if (!target) continue;
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    sheets.push({ name, path });
  }
  if (sheets.length === 0) {
    for (const k of entries.keys()) {
      if (/^xl\/worksheets\/[^/]+\.xml$/.test(k)) sheets.push({ name: k, path: k });
    }
  }

  const out: ParsedSheet[] = [];
  for (const s of sheets) {
    const xml = await get(s.path);
    if (!xml) continue;
    out.push({ name: s.name, rows: parseSheetXml(xml, shared) });
  }
  return out;
}

function parseSheetXml(xml: string, shared: string[]): SheetRows {
  const rows: SheetRows = [];
  // Self-closing <row r="5"/> (formatted empty row) must not swallow the following row.
  const rowRe = /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
  let rm: RegExpExecArray | null;
  let nextRow = 0;
  while ((rm = rowRe.exec(xml))) {
    const rAttr = attr(`<row${rm[1]}>`, 'r');
    const r = rAttr ? Number(rAttr) - 1 : nextRow;
    nextRow = r + 1;
    if (rm[2] === undefined) {
      rows[r] = [];
      continue;
    }
    const row: CellValue[] = [];
    const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
    let cm: RegExpExecArray | null;
    let nextCol = 0;
    while ((cm = cellRe.exec(rm[2]))) {
      const open = `<c${cm[1]}>`;
      const ref = attr(open, 'r');
      const c = ref ? colIndex(ref) : nextCol;
      nextCol = c + 1;
      const type = attr(open, 't');
      const inner = cm[2] ?? '';
      const v = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner)?.[1];
      let value: CellValue = null;
      if (type === 's') value = v != null ? shared[Number(v)] ?? '' : null;
      else if (type === 'inlineStr') value = allText(inner);
      else if (type === 'str' || type === 'e') value = v != null ? decodeXml(v) : null;
      else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (v != null && v !== '') {
        const n = Number(v);
        value = Number.isFinite(n) ? n : decodeXml(v);
      }
      row[c] = value;
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
    rows[r] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}

/* ---------------- csv ---------------- */

export function readCsv(text: string): ParsedSheet[] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0)
    ? ';'
    : firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows: SheetRows = [];
  let row: CellValue[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) {
      row.push(cur === '' ? null : cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cur === '' ? null : cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  if (cur !== '' || row.length > 0) {
    row.push(cur === '' ? null : cur);
    rows.push(row);
  }
  return [{ name: 'CSV', rows }];
}

/** Detect the real format from the file's bytes (not its name) and read it. */
export async function readSpreadsheetBuffer(buf: ArrayBuffer): Promise<ParsedSheet[]> {
  const b = new Uint8Array(buf, 0, Math.min(buf.byteLength, 1024));
  if (b[0] === 0x50 && b[1] === 0x4b) return readXlsx(buf); // "PK" → .xlsx (zip)
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return readBiff8(buf); // OLE2 → .xls
  const text = decodeText(buf);
  const head = text.slice(0, 2000).trimStart().toLowerCase();
  if (head.startsWith('<')) {
    if (/urn:schemas-microsoft-com:office:spreadsheet|<(ss:)?workbook\b/.test(head) && /<(ss:)?worksheet\b/i.test(text)) {
      return readSpreadsheetMl(text);
    }
    if (/<table\b/i.test(text)) return readHtmlTables(text);
  }
  return readCsv(text);
}

function decodeText(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  return new TextDecoder().decode(b);
}

export async function readSpreadsheetFile(file: File): Promise<ParsedSheet[]> {
  return readSpreadsheetBuffer(await file.arrayBuffer());
}
