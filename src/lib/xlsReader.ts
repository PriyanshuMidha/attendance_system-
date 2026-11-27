/**
 * Dependency-free readers for the legacy ".xls" family:
 *  - BIFF8 (Excel 97–2003) inside an OLE2 compound file
 *  - HTML tables saved with an .xls name (common in biometric software exports)
 *  - SpreadsheetML 2003 XML saved with an .xls name
 * Values come back as string | number | null, same as xlsxReader.
 */
import type { CellValue, ParsedSheet, SheetRows } from './xlsxReader';

/* ====================== OLE2 compound file ====================== */

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

function readCompoundStream(buf: ArrayBuffer, wanted: string[]): Uint8Array {
  const dv = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const sectorSize = 1 << dv.getUint16(0x1e, true);
  const miniSectorSize = 1 << dv.getUint16(0x20, true);
  const firstDirSector = dv.getUint32(0x30, true);
  const miniCutoff = dv.getUint32(0x38, true);
  const firstMiniFat = dv.getUint32(0x3c, true);
  const firstDifat = dv.getUint32(0x44, true);
  const numDifat = dv.getUint32(0x48, true);

  const sectorOffset = (id: number) => (id + 1) * sectorSize;

  // FAT sector list from header DIFAT + DIFAT chain
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = dv.getUint32(0x4c + i * 4, true);
    if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
  }
  let difat = firstDifat;
  for (let n = 0; n < numDifat && difat !== ENDOFCHAIN && difat !== FREESECT; n++) {
    const off = sectorOffset(difat);
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per; i++) {
      const s = dv.getUint32(off + i * 4, true);
      if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
    }
    difat = dv.getUint32(off + per * 4, true);
  }
  const fat: number[] = [];
  for (const s of fatSectors) {
    const off = sectorOffset(s);
    for (let i = 0; i < sectorSize / 4; i++) fat.push(dv.getUint32(off + i * 4, true));
  }

  const chain = (start: number, table: number[]) => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== ENDOFCHAIN && s !== FREESECT && s < table.length; s = table[s]) {
      if (seen.has(s)) throw new Error('Corrupt .xls file (sector loop)');
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  const readChain = (start: number, size?: number) => {
    const ids = chain(start, fat);
    const out = new Uint8Array(ids.length * sectorSize);
    ids.forEach((id, i) => {
      const off = sectorOffset(id);
      out.set(bytes.subarray(off, Math.min(off + sectorSize, bytes.length)), i * sectorSize);
    });
    return size != null ? out.subarray(0, size) : out;
  };

  // Directory entries
  const dir = readChain(firstDirSector);
  const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  type Entry = { name: string; type: number; start: number; size: number };
  const entries: Entry[] = [];
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    const nameLen = ddv.getUint16(off + 0x40, true);
    let name = '';
    for (let i = 0; i + 1 < nameLen - 1; i += 2) name += String.fromCharCode(ddv.getUint16(off + i, true));
    entries.push({
      name,
      type: dir[off + 0x42],
      start: ddv.getUint32(off + 0x74, true),
      size: ddv.getUint32(off + 0x78, true),
    });
  }
  const root = entries.find((e) => e.type === 5);
  // Stream names are case-insensitive in OLE2 ("Workbook", "WORKBOOK" from some exporters, "Book" for BIFF5).
  const wantedLower = wanted.map((w) => w.toLowerCase());
  const target = entries.find((e) => e.type === 2 && wantedLower.includes(e.name.toLowerCase()));
  if (!target) throw new Error('This .xls file has no workbook data (or is not an Excel file).');

  if (target.size >= miniCutoff || !root) return readChain(target.start, target.size);

  // Small stream → lives in the mini stream
  const miniFatRaw = readChain(firstMiniFat);
  const mdv = new DataView(miniFatRaw.buffer, miniFatRaw.byteOffset, miniFatRaw.byteLength);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatRaw.length; i += 4) miniFat.push(mdv.getUint32(i, true));
  const miniStream = readChain(root.start, root.size);
  const ids = chain(target.start, miniFat);
  const out = new Uint8Array(ids.length * miniSectorSize);
  ids.forEach((id, i) =>
    out.set(miniStream.subarray(id * miniSectorSize, (id + 1) * miniSectorSize), i * miniSectorSize)
  );
  return out.subarray(0, target.size);
}

/* ====================== BIFF8 ====================== */

type Rec = { type: number; data: Uint8Array; offset: number };

function* records(stream: Uint8Array, start = 0): Generator<Rec> {
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  let p = start;
  while (p + 4 <= stream.length) {
    const type = dv.getUint16(p, true);
    const len = dv.getUint16(p + 2, true);
    yield { type, data: stream.subarray(p + 4, p + 4 + len), offset: p };
    p += 4 + len;
  }
}

function u16(d: Uint8Array, o: number) {
  return d[o] | (d[o + 1] << 8);
}
function u32(d: Uint8Array, o: number) {
  return (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
}
function f64(d: Uint8Array, o: number) {
  return new DataView(d.buffer, d.byteOffset + o, 8).getFloat64(0, true);
}

function decodeChars(d: Uint8Array, o: number, count: number, high: boolean): string {
  let s = '';
  if (high) for (let i = 0; i < count; i++) s += String.fromCharCode(u16(d, o + i * 2));
  else for (let i = 0; i < count; i++) s += String.fromCharCode(d[o + i]);
  return s;
}

/** XLUnicodeString with 16-bit length (LABEL, STRING records). */
function unicodeString16(d: Uint8Array, o: number): string {
  const cch = u16(d, o);
  const flags = d[o + 2];
  return decodeChars(d, o + 3, cch, (flags & 1) === 1);
}

function rkValue(rk: number): number {
  let v: number;
  if (rk & 2) v = rk >> 2;
  else {
    const b = new DataView(new ArrayBuffer(8));
    b.setUint32(4, rk & 0xfffffffc, true);
    v = b.getFloat64(0, true);
  }
  return rk & 1 ? v / 100 : v;
}

/** Shared String Table, which may continue across CONTINUE records. */
function parseSst(segments: Uint8Array[]): string[] {
  const out: string[] = [];
  let seg = 0;
  let pos = 8; // skip cstTotal + cstUnique in first segment
  const cur = () => segments[seg];
  const ensure = () => {
    while (seg < segments.length && pos >= cur().length) {
      seg++;
      pos = 0;
    }
  };
  const byte = () => {
    ensure();
    return cur()[pos++];
  };
  const word = () => byte() | (byte() << 8);
  const dword = () => (word() | (word() << 16)) >>> 0;
  const skip = (n: number) => {
    while (n > 0) {
      ensure();
      if (seg >= segments.length) return;
      const take = Math.min(n, cur().length - pos);
      pos += take;
      n -= take;
    }
  };
  const total = u32(segments[0], 4);
  for (let i = 0; i < total; i++) {
    ensure();
    if (seg >= segments.length) break;
    const cch = word();
    const flags = byte();
    let high = (flags & 1) === 1;
    const rich = (flags & 8) !== 0 ? word() : 0;
    const ext = (flags & 4) !== 0 ? dword() : 0;
    let s = '';
    let left = cch;
    while (left > 0) {
      if (pos >= cur().length) {
        seg++;
        pos = 0;
        if (seg >= segments.length) break;
        high = (cur()[pos++] & 1) === 1; // continuation re-states the char width
      }
      const avail = Math.floor((cur().length - pos) / (high ? 2 : 1));
      const take = Math.min(left, avail);
      s += decodeChars(cur(), pos, take, high);
      pos += take * (high ? 2 : 1);
      left -= take;
    }
    skip(rich * 4 + ext);
    out.push(s);
  }
  return out;
}

export function readBiff8(buf: ArrayBuffer): ParsedSheet[] {
  const stream = readCompoundStream(buf, ['Workbook', 'Book']);
  const first = records(stream).next().value as Rec | undefined;
  if (!first || first.type !== 0x0809) throw new Error('Unrecognised .xls format.');
  if (u16(first.data, 0) !== 0x0600) {
    throw new Error('This .xls is from a very old Excel version. Please open it in Excel and "Save As" .xlsx.');
  }

  // Workbook globals: sheet list + shared strings
  const sheets: { name: string; pos: number }[] = [];
  let sst: string[] = [];
  const globals: Rec[] = [];
  for (const r of records(stream)) {
    globals.push(r);
    if (r.type === 0x000a) break; // end of workbook globals
  }
  for (let i = 0; i < globals.length; i++) {
    const r = globals[i];
    if (r.type === 0x002f) throw new Error('This .xls file is password protected. Remove the password and try again.');
    if (r.type === 0x0085) {
      const pos = u32(r.data, 0);
      const kind = r.data[5];
      const cch = r.data[6];
      const high = (r.data[7] & 1) === 1;
      if (kind === 0) sheets.push({ pos, name: decodeChars(r.data, 8, cch, high) });
    } else if (r.type === 0x00fc) {
      const segs = [r.data];
      while (i + 1 < globals.length && globals[i + 1].type === 0x003c) segs.push(globals[++i].data);
      sst = parseSst(segs);
    }
  }

  const out: ParsedSheet[] = [];
  for (const sh of sheets) {
    const rows: SheetRows = [];
    const set = (r: number, c: number, v: CellValue) => {
      (rows[r] ??= [])[c] = v;
    };
    let pendingFormula: { r: number; c: number } | null = null;
    let depth = 0;
    for (const r of records(stream, sh.pos)) {
      const d = r.data;
      if (r.type === 0x0809) {
        depth++;
        continue;
      }
      if (r.type === 0x000a) {
        if (--depth <= 0) break;
        continue;
      }
      if (depth > 1) continue; // embedded chart etc.
      switch (r.type) {
        case 0x00fd: // LABELSST
          set(u16(d, 0), u16(d, 2), sst[u32(d, 6)] ?? '');
          break;
        case 0x0204: // LABEL
        case 0x00d6: // RSTRING
          set(u16(d, 0), u16(d, 2), unicodeString16(d, 6));
          break;
        case 0x0203: // NUMBER
          set(u16(d, 0), u16(d, 2), f64(d, 6));
          break;
        case 0x027e: // RK
          set(u16(d, 0), u16(d, 2), rkValue(u32(d, 6)));
          break;
        case 0x00bd: {
          // MULRK
          const row = u16(d, 0);
          const firstCol = u16(d, 2);
          const n = (d.length - 6) / 6;
          for (let i = 0; i < n; i++) set(row, firstCol + i, rkValue(u32(d, 4 + i * 6 + 2)));
          break;
        }
        case 0x0205: // BOOLERR
          if (d[7] === 0) set(u16(d, 0), u16(d, 2), d[6] ? 'TRUE' : 'FALSE');
          break;
        case 0x0006: {
          // FORMULA (cached result)
          const row = u16(d, 0);
          const col = u16(d, 2);
          if (d[12] === 0xff && d[13] === 0xff) {
            if (d[6] === 0) pendingFormula = { r: row, c: col }; // string result in next STRING record
            else if (d[6] === 1) set(row, col, d[8] ? 'TRUE' : 'FALSE');
          } else set(row, col, f64(d, 6));
          break;
        }
        case 0x0207: // STRING (formula string result)
          if (pendingFormula) set(pendingFormula.r, pendingFormula.c, unicodeString16(d, 0));
          pendingFormula = null;
          break;
      }
    }
    for (let i = 0; i < rows.length; i++) {
      const row = (rows[i] ??= []);
      for (let j = 0; j < row.length; j++) if (row[j] === undefined) row[j] = null;
    }
    out.push({ name: sh.name, rows });
  }
  return out;
}

/* ====================== HTML / SpreadsheetML ====================== */

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_m, e: string) => {
      const k = e.toLowerCase();
      if (k === 'amp') return '&';
      if (k === 'lt') return '<';
      if (k === 'gt') return '>';
      if (k === 'quot') return '"';
      if (k === 'apos') return "'";
      const code = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function cleanCellHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t\r]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

/** HTML table(s) saved as .xls. Each <table> becomes rows appended to one sheet. */
export function readHtmlTables(text: string): ParsedSheet[] {
  const rows: SheetRows = [];
  const occupied: Record<number, Set<number>> = {};
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rm: RegExpExecArray | null;
  let r = 0;
  while ((rm = rowRe.exec(text))) {
    const row: CellValue[] = (rows[r] ??= []);
    const taken = (occupied[r] ??= new Set());
    let c = 0;
    const cellRe = /<t([dh])\b([^>]*)>([\s\S]*?)<\/t\1>/gi;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[1]))) {
      while (taken.has(c)) c++;
      const colspan = Math.max(1, Number(/colspan\s*=\s*["']?(\d+)/i.exec(cm[2])?.[1] ?? 1));
      const rowspan = Math.max(1, Number(/rowspan\s*=\s*["']?(\d+)/i.exec(cm[2])?.[1] ?? 1));
      const v = cleanCellHtml(cm[3]);
      row[c] = v === '' ? null : v;
      for (let dr = 0; dr < rowspan; dr++) {
        const t = (occupied[r + dr] ??= new Set());
        for (let dc = 0; dc < colspan; dc++) if (dr || dc) t.add(c + dc);
      }
      c += colspan;
    }
    r++;
  }
  for (let i = 0; i < rows.length; i++) {
    const row = (rows[i] ??= []);
    for (let j = 0; j < row.length; j++) if (row[j] === undefined) row[j] = null;
  }
  return [{ name: 'Sheet1', rows }];
}

/** Excel 2003 "XML Spreadsheet" saved as .xls. */
export function readSpreadsheetMl(text: string): ParsedSheet[] {
  const out: ParsedSheet[] = [];
  const wsRe = /<(?:ss:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:ss:)?Worksheet>/gi;
  let wm: RegExpExecArray | null;
  while ((wm = wsRe.exec(text))) {
    const name = /(?:ss:)?Name="([^"]*)"/i.exec(wm[1])?.[1] ?? `Sheet${out.length + 1}`;
    const rows: SheetRows = [];
    let r = -1;
    for (const rowM of wm[2].matchAll(/<(?:ss:)?Row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:ss:)?Row>)/gi)) {
      const idx = /(?:ss:)?Index="(\d+)"/i.exec(rowM[1])?.[1];
      r = idx ? Number(idx) - 1 : r + 1;
      const row: CellValue[] = (rows[r] ??= []);
      let c = -1;
      for (const cellM of (rowM[2] ?? '').matchAll(/<(?:ss:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:ss:)?Cell>)/gi)) {
        const ci = /(?:ss:)?Index="(\d+)"/i.exec(cellM[1])?.[1];
        c = ci ? Number(ci) - 1 : c + 1;
        const dataM = /<(?:ss:)?Data\b([^>]*)>([\s\S]*?)<\/(?:ss:)?Data>/i.exec(cellM[2] ?? '');
        if (!dataM) continue;
        const type = /(?:ss:)?Type="(\w+)"/i.exec(dataM[1])?.[1];
        const raw = decodeEntities(dataM[2].replace(/<[^>]+>/g, ''));
        if (type === 'Number') {
          const n = Number(raw);
          row[c] = Number.isFinite(n) ? n : raw;
        } else row[c] = raw === '' ? null : raw;
      }
    }
    for (let i = 0; i < rows.length; i++) {
      const row = (rows[i] ??= []);
      for (let j = 0; j < row.length; j++) if (row[j] === undefined) row[j] = null;
    }
    out.push({ name, rows });
  }
  return out;
}
