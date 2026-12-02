/**
 * Biometric (fingerprint machine) monthly export → per-employee daily attendance.
 *
 * Expected layout (one row per employee, one column per day):
 *   Employee Code | Employee Name | 1 | 2 | … | 31
 * Day cells: "A" = absent, "WO"/"WO-I" = week off, blank = no data,
 * "10:52\n20:58" = punch-in + punch-out (one or more times in the cell).
 */
import type { CellValue, ParsedSheet, SheetRows } from './xlsxReader';

/** Punch-in strictly after this time is late (10:45 itself is on time). */
export const LATE_AFTER = '10:45';
/** This many late days or more in a month → Delayed Salary. */
export const DELAYED_SALARY_MIN_LATE_DAYS = 16;
/** A lone punch at/after this time is treated as a punch-out (missing punch-in), not a late arrival. */
export const LONE_PUNCH_OUT_FROM = '15:00';

export type DayStatus = 'present' | 'absent' | 'weekoff';

export interface AttendanceDay {
  day: number;
  status: DayStatus;
  /** HH:MM, 24h */
  in?: string;
  out?: string;
}

export interface MonthAttendance {
  month: number;
  year: number;
  days: AttendanceDay[];
  importedAt?: string;
  fileName?: string;
}

export interface AttendanceSummary {
  /** Days with a punch (or marked present) */
  present: number;
  weekOff: number;
  absent: number;
  /** Days of the month with nothing recorded */
  noData: number;
  onTime: number;
  late: number;
  /** Present days with only a punch-out (cannot judge late/on-time) */
  missingIn: number;
  /** Present days with a punch-in but no punch-out */
  missingOut: number;
  /** HH:MM or null */
  avgIn: string | null;
  avgOut: string | null;
  delayedSalary: boolean;
}

/* ---------------- time helpers ---------------- */

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function fromMinutes(min: number): string {
  const m = Math.round(min);
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function formatTime12(hhmm: string | null | undefined): string {
  if (!hhmm) return '—';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function isLate(punchIn: string | undefined): boolean {
  return !!punchIn && toMinutes(punchIn) > toMinutes(LATE_AFTER);
}

/* ---------------- cell parsing ---------------- */

const TIME_RE = /(\d{1,2}):(\d{2})/g;

function extractTimes(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(TIME_RE)) {
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h < 24 && mi < 60) out.push(h * 60 + mi);
  }
  return out;
}

function fromTimes(day: number, mins: number[]): AttendanceDay {
  const sorted = Array.from(new Set(mins)).sort((a, b) => a - b);
  if (sorted.length >= 2) {
    return { day, status: 'present', in: fromMinutes(sorted[0]), out: fromMinutes(sorted[sorted.length - 1]) };
  }
  const t = sorted[0];
  return t >= toMinutes(LONE_PUNCH_OUT_FROM)
    ? { day, status: 'present', out: fromMinutes(t) }
    : { day, status: 'present', in: fromMinutes(t) };
}

/** Returns null for a blank / unrecognised cell (= no data). */
export function parseDayCell(day: number, cell: CellValue): AttendanceDay | null {
  if (cell == null) return null;
  if (typeof cell === 'number') {
    // Excel stores a bare time as a fraction of a day.
    if (cell > 0 && cell < 1) return fromTimes(day, [Math.round(cell * 1440) % 1440]);
    return null;
  }
  const text = cell.trim();
  if (!text) return null;
  const times = extractTimes(text);
  if (times.length > 0) {
    // Footer/label text that happens to contain a time ("Printed On : 03/11/2026 17:11") is not a punch.
    if (/[a-z]{3,}/i.test(text)) return null;
    return fromTimes(day, times);
  }
  // Status codes (exact words, so e.g. "HD" is not mistaken for "H" = holiday).
  const up = text.toUpperCase().replace(/[\s_.]+/g, '');
  if (/^(WO(-?I)?|W\/O|WEEKOFF|WEEKLYOFF|OFF|H|HOL|HOLIDAY|PH)$/.test(up)) return { day, status: 'weekoff' };
  if (/^(A|AB|ABS|ABSENT|LWP|LOP)$/.test(up)) return { day, status: 'absent' };
  if (/^(P|PR|PRESENT|HD|HALFDAY|½P|P\/2)$/.test(up)) return { day, status: 'present' };
  return null;
}

/* ---------------- summary ---------------- */

export function summarizeAttendance(
  days: AttendanceDay[],
  month: number,
  year: number
): AttendanceSummary {
  const total = daysInMonth(year, month);
  let present = 0;
  let weekOff = 0;
  let absent = 0;
  let onTime = 0;
  let late = 0;
  let missingIn = 0;
  let missingOut = 0;
  let inSum = 0;
  let inCount = 0;
  let outSum = 0;
  let outCount = 0;
  const seen = new Set<number>();
  for (const d of days) {
    if (d.day < 1 || d.day > total || seen.has(d.day)) continue;
    seen.add(d.day);
    if (d.status === 'weekoff') weekOff++;
    else if (d.status === 'absent') absent++;
    else {
      present++;
      if (d.in) {
        inSum += toMinutes(d.in);
        inCount++;
        if (isLate(d.in)) late++;
        else onTime++;
      } else if (d.out) {
        missingIn++;
      }
      if (d.out) {
        outSum += toMinutes(d.out);
        outCount++;
      } else if (d.in) {
        missingOut++;
      }
    }
  }
  return {
    present,
    weekOff,
    absent,
    noData: total - seen.size,
    onTime,
    late,
    missingIn,
    missingOut,
    avgIn: inCount ? fromMinutes(inSum / inCount) : null,
    avgOut: outCount ? fromMinutes(outSum / outCount) : null,
    delayedSalary: late >= DELAYED_SALARY_MIN_LATE_DAYS,
  };
}

/* ---------------- sheet parsing ---------------- */

export interface ParsedEmployeeRow {
  rowNumber: number;
  code: string;
  name: string;
  days: AttendanceDay[];
}

export interface ParsedBiometricFile {
  sheetName: string;
  /** Detected from the file, if possible */
  month: number | null;
  year: number | null;
  /** Highest day column found (28–31) */
  dayColumns: number;
  rows: ParsedEmployeeRow[];
}

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

function excelSerialToDate(serial: number): { day: number; month: number; year: number } {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000);
  return { day: d.getUTCDate(), month: d.getUTCMonth() + 1, year: d.getUTCFullYear() };
}

function cellText(c: CellValue): string {
  if (c == null) return '';
  if (typeof c === 'number') return Number.isInteger(c) ? String(c) : String(c);
  return c.trim();
}

/** Day number (1–31) represented by a header cell, plus month/year when the header is a real date. */
function headerDay(c: CellValue): { day: number; month?: number; year?: number } | null {
  if (typeof c === 'number') {
    if (Number.isInteger(c) && c >= 1 && c <= 31) return { day: c };
    if (c >= 30000 && c < 80000) return excelSerialToDate(c);
    return null;
  }
  if (typeof c === 'string') {
    const m = /^\s*(\d{1,2})(?!\d|:)/.exec(c);
    if (m) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 31) return { day: n };
    }
  }
  return null;
}

function findHeader(rows: SheetRows): { row: number; dayCol: Map<number, number>; month?: number; year?: number } | null {
  const limit = Math.min(rows.length, 60);
  for (let r = 0; r < limit; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const first = headerDay(row[c]);
      if (!first || first.day !== 1) continue;
      const dayCol = new Map<number, number>([[1, c]]);
      let expect = 2;
      for (let k = c + 1; k < row.length && expect <= 31; k++) {
        const h = headerDay(row[k]);
        if (!h) {
          if (row[k] == null || cellText(row[k]) === '') continue; // tolerate gaps
          break;
        }
        if (h.day !== expect) break;
        dayCol.set(expect, k);
        expect++;
      }
      if (dayCol.size >= 28) return { row: r, dayCol, month: first.month, year: first.year };
    }
  }
  return null;
}

function monthFromText(s: string): { month: number; year: number } | null {
  const named = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-/,.']*(\d{4})/.exec(s);
  if (named) return { month: MONTHS.findIndex((m) => m.startsWith(named[1])) + 1, year: Number(named[2]) };
  const iso = /(\d{4})-(\d{2})-\d{2}/.exec(s);
  if (iso) return { month: Number(iso[2]), year: Number(iso[1]) };
  // Indian order dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy
  const dmy = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(s);
  if (dmy && Number(dmy[1]) <= 31 && Number(dmy[2]) >= 1 && Number(dmy[2]) <= 12) {
    return { month: Number(dmy[2]), year: Number(dmy[3]) };
  }
  return null;
}

/** Dates on "Printed On / Generated" lines are about the export, not the attendance month. */
const NOT_PERIOD = /print|generat|run on|created|export/;
const PERIOD_LABEL = /period|month|from|duration|attendance for/;

function detectMonth(rows: SheetRows, upto: number): { month: number; year: number } | null {
  const limit = Math.min(upto, rows.length);
  // Pass 1: cells labelled as the period ("For Period : 1-Oct-2026 To 31-Oct-2026", "Month: 10/2026").
  // Pass 2: any other date text above the table, except print/generated stamps.
  for (const labelledOnly of [true, false]) {
    for (let r = 0; r < limit; r++) {
      const row = rows[r] ?? [];
      for (let c = 0; c < row.length; c++) {
        const v = row[c];
        const label = row.slice(Math.max(0, c - 2), c).map(cellText).join(' ').toLowerCase();
        if (typeof v === 'number' && v >= 30000 && v < 80000) {
          if (PERIOD_LABEL.test(label) && !NOT_PERIOD.test(label)) {
            const d = excelSerialToDate(v);
            return { month: d.month, year: d.year };
          }
          continue;
        }
        if (typeof v !== 'string') continue;
        const s = v.toLowerCase();
        const context = `${label} ${s}`;
        if (NOT_PERIOD.test(context)) continue;
        if (labelledOnly && !PERIOD_LABEL.test(context)) continue;
        const found = monthFromText(s);
        if (found) return found;
      }
    }
  }
  return null;
}

function findLabelColumns(rows: SheetRows, headerRow: number, firstDayCol: number) {
  let nameCol = -1;
  let codeCol = -1;
  for (const r of [headerRow, headerRow - 1, headerRow + 1]) {
    const row = rows[r];
    if (!row) continue;
    for (let c = 0; c < firstDayCol; c++) {
      const t = cellText(row[c]).toLowerCase();
      if (!t) continue;
      if (nameCol < 0 && /name/.test(t)) nameCol = c;
      else if (codeCol < 0 && /^emp\.?$|code|id|enrol|no\.?$|number|s\.?\s?no/.test(t)) codeCol = c;
    }
    if (nameCol >= 0) break;
  }
  if (nameCol < 0) {
    // Fall back to the column left of day 1 holding the most text values.
    let best = -1;
    let bestCount = 0;
    for (let c = 0; c < firstDayCol; c++) {
      let n = 0;
      for (let r = headerRow + 1; r < rows.length; r++) {
        const v = rows[r]?.[c];
        if (typeof v === 'string' && /[a-z]/i.test(v)) n++;
      }
      if (n > bestCount) {
        best = c;
        bestCount = n;
      }
    }
    nameCol = best;
  }
  if (codeCol === nameCol) codeCol = -1;
  return { nameCol, codeCol };
}

export function normalizeCode(c: CellValue): string {
  const t = cellText(c);
  return /^\d+(\.0+)?$/.test(t) ? String(parseInt(t, 10)) : t;
}

export function parseBiometricSheets(sheets: ParsedSheet[]): ParsedBiometricFile {
  for (const sheet of sheets) {
    const header = findHeader(sheet.rows);
    if (!header) continue;
    const firstDayCol = header.dayCol.get(1)!;
    const { nameCol, codeCol } = findLabelColumns(sheet.rows, header.row, firstDayCol);
    if (nameCol < 0) continue;
    const detected =
      header.month && header.year
        ? { month: header.month, year: header.year }
        : detectMonth(sheet.rows, header.row);

    const rows: ParsedEmployeeRow[] = [];
    for (let r = header.row + 1; r < sheet.rows.length; r++) {
      const row = sheet.rows[r] ?? [];
      const name = cellText(row[nameCol]).replace(/\s+/g, ' ');
      const code = codeCol >= 0 ? normalizeCode(row[codeCol]) : '';
      // Every real employee row has a name; this skips page footers ("Generated By …", "Page 2 of 2"),
      // company/location lines and repeated day-number header rows.
      if (!name) continue;
      if (/name/i.test(name) && /code|id/i.test(cellText(row[codeCol] ?? null))) continue; // repeated header
      const days: AttendanceDay[] = [];
      for (const [day, col] of header.dayCol) {
        const d = parseDayCell(day, row[col] ?? null);
        if (d) days.push(d);
      }
      if (!name && days.length === 0) continue;
      rows.push({ rowNumber: r + 1, code, name, days });
    }
    return {
      sheetName: sheet.name,
      month: detected?.month ?? null,
      year: detected?.year ?? null,
      dayColumns: Math.max(...header.dayCol.keys()),
      rows,
    };
  }
  throw new Error(
    'Could not find the attendance table. The sheet needs a header row with an employee name column and day columns 1, 2, 3 … 31.'
  );
}

/**
 * Days that look like a company holiday / closure: at least `minShare` of the employees
 * with data that day are marked absent (e.g. everyone "A" the day after Diwali).
 */
export function detectHolidayDays(rows: { days: AttendanceDay[] }[], minShare = 0.9): number[] {
  const out: number[] = [];
  for (let day = 1; day <= 31; day++) {
    let absent = 0;
    let withData = 0;
    for (const r of rows) {
      const d = r.days.find((x) => x.day === day);
      if (!d || d.status === 'weekoff') continue;
      withData++;
      if (d.status === 'absent') absent++;
    }
    if (withData >= 5 && absent / withData >= minShare) out.push(day);
  }
  return out;
}

/** Absent marks on company-holiday days become holidays (not counted as anyone's absence). */
export function applyHolidayDays(days: AttendanceDay[], holidays: number[]): AttendanceDay[] {
  if (holidays.length === 0) return days;
  const set = new Set(holidays);
  return days.map((d) => (d.status === 'absent' && set.has(d.day) ? { day: d.day, status: 'weekoff' } : d));
}

/** Drop days outside the month and before the employee's joining date. */
export function clipDaysForEmployee(
  days: AttendanceDay[],
  month: number,
  year: number,
  dateOfJoining?: string
): AttendanceDay[] {
  const total = daysInMonth(year, month);
  let firstDay = 1;
  const m = dateOfJoining ? /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOfJoining) : null;
  if (m) {
    const jy = Number(m[1]);
    const jm = Number(m[2]);
    const jd = Number(m[3]);
    if (jy > year || (jy === year && jm > month)) firstDay = total + 1;
    else if (jy === year && jm === month) firstDay = jd;
  }
  return days.filter((d) => d.day >= firstDay && d.day <= total);
}

/* ---------------- matching ---------------- */

/** Honorifics ignored when comparing names ("Pappu Ji" = "pappu"). */
const HONORIFICS = new Set(['ji', 'jee', 'mr', 'mrs', 'ms', 'shri', 'sri', 'smt']);

/** Split "pappuJi" / "Rani raj" / "alokTirkey" into lowercase words, honorifics removed. */
export function nameTokens(name: string): string[] {
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const kept = words.filter((w) => !HONORIFICS.has(w));
  return kept.length ? kept : words;
}

/** Exact-match key: case, spaces and honorifics ignored ("PAPPU JI" = "pappuJi" = "pappu"). */
export function normalizeName(name: string): string {
  return nameTokens(name).join('');
}

/** Rough phonetic key for Hindi names spelled in English (sanjeev ≈ sanjiv, easha ≈ esha, kashabb ≈ kashab). */
function phonetic(word: string): string {
  return word
    .replace(/(.)\1+/g, '$1')
    .replace(/ee|ii/g, 'i')
    .replace(/oo|uu/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/ea/g, 'e')
    .replace(/chh/g, 'ch')
    .replace(/([bdgkpt])h/g, '$1')
    .replace(/sh/g, 's')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/q/g, 'k')
    .replace(/h$/, '');
}

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** 0–1 similarity of two names (case/spaces ignored). */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const base = 1 - editDistance(x, y) / Math.max(x.length, y.length);
  // "pappu" vs "pappuji": one name contained in the other
  const contained = Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x));
  return contained ? Math.max(base, 0.8) : base;
}

function wordSimilarity(a: string, b: string): number {
  const x = phonetic(a);
  const y = phonetic(b);
  if (!x || !y) return 0;
  return 1 - editDistance(x, y) / Math.max(x.length, y.length);
}

/**
 * Score for suggesting `fileName` → `appName`: first names compared separately from surnames,
 * with a penalty when one side has a surname the other lacks.
 */
export function suggestionScore(fileName: string, appName: string): number {
  const a = nameTokens(fileName);
  const b = nameTokens(appName);
  if (!a.length || !b.length) return 0;
  const first = wordSimilarity(a[0], b[0]);
  let token: number;
  if (a.length > 1 && b.length > 1) {
    token = 0.6 * first + 0.4 * wordSimilarity(a.slice(1).join(''), b.slice(1).join(''));
  } else if (a.length > 1) {
    token = 0.75 * first; // file has a surname the app name lacks → probably a different person
  } else if (b.length > 1) {
    token = 0.9 * first; // app name adds a surname ("vikas" → "Vikas Kumar")
  } else {
    token = first;
  }
  return Math.max(token, nameSimilarity(fileName, appName) * 0.95);
}

/** Closest existing employee for a name that did not match exactly (null if nothing is close). */
export function suggestEmployee<T extends { id: string; name: string }>(
  name: string,
  employees: T[],
  minScore = 0.7
): T | null {
  let best: T | null = null;
  let bestScore = minScore;
  for (const e of employees) {
    const s = suggestionScore(name, e.name);
    if (s > bestScore) {
      best = e;
      bestScore = s;
    }
  }
  return best;
}

export function matchEmployee<T extends { id: string; name: string; biometricCode?: string }>(
  row: { code: string; name: string },
  employees: T[]
): { id: string; by: 'code' | 'name' } | null {
  if (row.code) {
    const byCode = employees.filter((e) => e.biometricCode && e.biometricCode === row.code);
    if (byCode.length === 1) return { id: byCode[0].id, by: 'code' };
  }
  const key = normalizeName(row.name);
  if (!key) return null;
  const byName = employees.filter((e) => normalizeName(e.name) === key);
  if (byName.length === 1) return { id: byName[0].id, by: 'name' };
  return null;
}
