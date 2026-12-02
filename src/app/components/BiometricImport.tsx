import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Fingerprint,
  UserPlus,
  Users,
  SkipForward,
} from 'lucide-react';
import { useEmployees } from '../context/EmployeeContext';
import { useViewMonth } from '../context/ViewMonthContext';
import { readSpreadsheetFile } from '../../lib/xlsxReader';
import {
  DELAYED_SALARY_MIN_LATE_DAYS,
  LATE_AFTER,
  LONE_PUNCH_OUT_FROM,
  clipDaysForEmployee,
  formatTime12,
  applyHolidayDays,
  detectHolidayDays,
  matchEmployee,
  normalizeName,
  parseBiometricSheets,
  suggestEmployee,
  summarizeAttendance,
  type ParsedBiometricFile,
} from '../../lib/biometric';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Row choice value: an employee id, NEW (create employee), or SKIP. */
const NEW = '__new__';
const SKIP = '';

type MatchKind = 'code' | 'name' | 'none';
type NewInfo = { salary: string; dateOfJoining: string };

export const BiometricImport = () => {
  const { employees, importAttendance, addEmployee } = useEmployees();
  const { month: viewMonth, year: viewYear, setViewMonthYear } = useViewMonth();
  const fileInput = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ParsedBiometricFile | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [month, setMonth] = useState(viewMonth);
  const [year, setYear] = useState(viewYear);
  /** per file row: employee id | NEW | SKIP */
  const [choice, setChoice] = useState<string[]>([]);
  const [autoMatch, setAutoMatch] = useState<MatchKind[]>([]);
  /** employee id the file row matched automatically ('' if none) */
  const [autoIds, setAutoIds] = useState<string[]>([]);
  const [newInfo, setNewInfo] = useState<NewInfo[]>([]);
  /** null = not answered yet, true = add them, false = user will check manually */
  const [addNewAnswer, setAddNewAnswer] = useState<boolean | null>(null);
  /** On by default: the machine's absent days become leaves, so Absent Days and salary follow the file. */
  const [addAbsentAsLeave, setAddAbsentAsLeave] = useState(true);
  /** Company holiday / closure days (nearly everyone absent) — not counted as anyone's absence. */
  const [detectedHolidays, setDetectedHolidays] = useState<number[]>([]);
  const [holidayDays, setHolidayDays] = useState<number[]>([]);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{ updated: number; created: string[]; errors: string[] } | null>(null);

  const sortedEmployees = useMemo(
    () => [...employees].sort((a, b) => a.name.localeCompare(b.name)),
    [employees]
  );
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const yearOptions = useMemo(() => {
    const now = new Date().getFullYear();
    return Array.from(new Set([now - 2, now - 1, now, now + 1, year])).sort();
  }, [year]);

  const handleFile = async (file: File) => {
    setParseError(null);
    setParsed(null);
    setResult(null);
    setAddNewAnswer(null);
    setFileName(file.name);
    setParsing(true);
    try {
      const sheets = await readSpreadsheetFile(file);
      const p = parseBiometricSheets(sheets);
      if (p.rows.length === 0) throw new Error('No employee rows found under the header row.');
      setParsed(p);
      if (p.month && p.year) {
        setMonth(p.month);
        setYear(p.year);
      }
      const matches = p.rows.map((r) => matchEmployee(r, employees));
      setChoice(matches.map((m) => m?.id ?? SKIP));
      setAutoMatch(matches.map((m) => m?.by ?? 'none'));
      setAutoIds(matches.map((m) => m?.id ?? ''));
      setNewInfo(p.rows.map(() => ({ salary: '', dateOfJoining: '' })));
      const hol = detectHolidayDays(p.rows);
      setDetectedHolidays(hol);
      setHolidayDays(hol);
    } catch (e) {
      setParseError(e instanceof Error ? e.message : 'Could not read this file');
    } finally {
      setParsing(false);
    }
  };

  const setRowChoice = (i: number, value: string) =>
    setChoice((prev) => prev.map((v, k) => (k === i ? value : v)));
  const setRowNewInfo = (i: number, patch: Partial<NewInfo>) =>
    setNewInfo((prev) => prev.map((v, k) => (k === i ? { ...v, ...patch } : v)));

  /** Rows whose name/code is not found in the app exactly. */
  const notInApp = useMemo(
    () => (parsed ? parsed.rows.map((_, i) => i).filter((i) => autoMatch[i] === 'none') : []),
    [parsed, autoMatch]
  );

  /**
   * For each unmatched row, the existing employee it most likely is (spelling differs), or ''.
   * Assigned greedily so two file rows never point at the same employee.
   */
  const likelyMatch = useMemo(() => {
    const out: string[] = parsed ? parsed.rows.map(() => '') : [];
    if (!parsed) return out;
    const used = new Set(autoIds.filter(Boolean));
    for (const i of notInApp) {
      const s = suggestEmployee(parsed.rows[i].name, employees.filter((e) => !used.has(e.id)));
      if (s) {
        out[i] = s.id;
        used.add(s.id);
      }
    }
    return out;
  }, [parsed, notInApp, autoIds, employees]);

  /** Unmatched rows that look like an existing employee vs. rows that are really new people. */
  const likelyExisting = notInApp.filter((i) => likelyMatch[i]);
  const trulyNew = notInApp.filter((i) => !likelyMatch[i]);
  const allLinked = likelyExisting.length > 0 && likelyExisting.every((i) => choice[i] === likelyMatch[i]);

  const linkAllLikely = () =>
    setChoice((prev) => prev.map((v, i) => (likelyMatch[i] && (v === SKIP || v === NEW) ? likelyMatch[i] : v)));

  /** Yes/No to "add as new" applies only to the truly new names. */
  const answerAddNew = (yes: boolean) => {
    setAddNewAnswer(yes);
    setChoice((prev) =>
      prev.map((v, i) => {
        if (!trulyNew.includes(i)) return v;
        if (yes) return v === SKIP ? NEW : v;
        return v === NEW ? SKIP : v;
      })
    );
  };

  const previewRows = useMemo(() => {
    if (!parsed) return [];
    const taken = new Set(choice.filter((c) => c && c !== NEW));
    return parsed.rows.map((row, i) => {
      const c = choice[i] ?? SKIP;
      const isNew = c === NEW;
      const emp = !isNew && c ? employeeById.get(c) : undefined;
      const joining = isNew ? newInfo[i]?.dateOfJoining || undefined : emp?.dateOfJoining;
      const days = applyHolidayDays(clipDaysForEmployee(row.days, month, year, joining), holidayDays);
      const summary = summarizeAttendance(days, month, year);
      const existing = emp?.monthlyAttendance?.find((a) => a.month === month && a.year === year);
      // Suggest only employees not already used by another row.
      const suggestion =
        autoMatch[i] === 'none'
          ? suggestEmployee(
              row.name,
              employees.filter((e) => !taken.has(e.id) || choice[i] === e.id)
            )
          : null;
      const firstPunch = row.days.find((d) => d.status === 'present')?.day;
      return { i, row, isNew, emp, days, summary, existing, suggestion, firstPunch };
    });
  }, [parsed, choice, newInfo, employeeById, employees, autoMatch, month, year, holidayDays]);

  const updateRows = previewRows.filter((p) => p.emp);
  const newRows = previewRows.filter((p) => p.isNew);
  const skipRows = previewRows.filter((p) => !p.emp && !p.isNew);

  const duplicateIds = useMemo(() => {
    const count = new Map<string, number>();
    for (const c of choice) if (c && c !== NEW) count.set(c, (count.get(c) ?? 0) + 1);
    return new Set(Array.from(count).filter(([, n]) => n > 1).map(([id]) => id));
  }, [choice]);

  const newNameProblems = useMemo(() => {
    const problems = new Map<number, string>();
    const seen = new Map<string, number>();
    const existingNames = new Set(employees.map((e) => normalizeName(e.name)));
    for (const p of newRows) {
      const key = normalizeName(p.row.name);
      if (!key) problems.set(p.i, 'Name is empty in the file');
      else if (existingNames.has(key)) problems.set(p.i, 'An employee with this name already exists');
      else if (seen.has(key)) problems.set(p.i, 'Same name appears twice in the file');
      seen.set(key, p.i);
      const salary = Number(newInfo[p.i]?.salary);
      if (!problems.has(p.i) && !(salary > 0)) problems.set(p.i, 'Enter monthly salary');
    }
    return problems;
  }, [newRows, newInfo, employees]);

  const monthMismatch =
    parsed?.month != null && parsed.year != null && (parsed.month !== month || parsed.year !== year);
  const canImport =
    employees.length > 0 &&
    (updateRows.length > 0 || newRows.length > 0) &&
    duplicateIds.size === 0 &&
    newNameProblems.size === 0;

  const handleImport = async () => {
    if (!canImport) return;
    const label = `${MONTHS[month - 1]} ${year}`;
    const replacing = updateRows.filter((p) => p.existing).length;
    const lines = [
      `Review before saving (${label}):`,
      '',
      `• Update ${updateRows.length} existing employee(s) — only this month's attendance is added, no new records.`,
      ...(replacing ? [`   (${replacing} already have data for ${label}; it will be replaced)`] : []),
      `• Add ${newRows.length} NEW employee(s)${newRows.length ? ': ' + newRows.map((p) => p.row.name).join(', ') : ''}`,
      `• Skip ${skipRows.length} row(s)${skipRows.length ? ': ' + skipRows.map((p) => p.row.name || `row ${p.row.rowNumber}`).join(', ') : ''}`,
      ...(holidayDays.length ? ['', `Company holiday(s), not counted as absence: ${holidayDays.map((d) => `${d} ${MONTHS[month - 1].slice(0, 3)}`).join(', ')}`] : []),
      ...(addAbsentAsLeave ? ['', 'Absent days will be added as leave, so Absent Days and salary follow the machine.'] : ['', 'Absent days will NOT be added as leave (salary stays as it is).']),
      '',
      'Continue?',
    ];
    if (!window.confirm(lines.join('\n'))) return;

    setImporting(true);
    setResult(null);
    const created: string[] = [];
    const errors: string[] = [];
    /** file row index → id of the employee created for it (so a retry never creates them twice) */
    const createdIds = new Map<number, string>();
    try {
      // 1) create new employees
      const rows: { employeeId: string; biometricCode?: string; days: typeof previewRows[number]['days'] }[] = [];
      for (const p of newRows) {
        try {
          const emp = await addEmployee({
            name: p.row.name.trim(),
            phone: '',
            salary: Number(newInfo[p.i].salary),
            dateOfJoining: newInfo[p.i].dateOfJoining || undefined,
          });
          created.push(emp.name);
          createdIds.set(p.i, emp.id);
          rows.push({ employeeId: emp.id, biometricCode: p.row.code || undefined, days: p.days });
        } catch (e) {
          errors.push(`${p.row.name}: could not create employee (${e instanceof Error ? e.message : 'error'})`);
        }
      }
      // 2) attendance for existing + newly created
      for (const p of updateRows) {
        rows.push({ employeeId: p.emp!.id, biometricCode: p.row.code || undefined, days: p.days });
      }
      let updated = 0;
      if (rows.length > 0) {
        const res = await importAttendance({ month, year, fileName, addAbsentAsLeave, rows });
        updated = res.updatedCount;
        errors.push(
          ...res.errors.map((e) => `${employeeById.get(e.employeeId)?.name ?? e.employeeId}: ${e.error}`)
        );
      }
      setViewMonthYear(month, year);
      setResult({ updated, created, errors });
      setParsed(null);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'Import failed');
      setResult({ updated: 0, created, errors });
      // Employees already created now exist: point their rows at them so "Save" again won't duplicate them.
      if (createdIds.size > 0) {
        setChoice((prev) => prev.map((v, i) => createdIds.get(i) ?? v));
        setAutoIds((prev) => prev.map((v, i) => createdIds.get(i) ?? v));
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-2xl text-gray-900 mb-1 flex items-center gap-2">
          <Fingerprint className="w-6 h-6 text-blue-600" /> Upload Fingerprint Data
        </h2>
        <p className="text-sm text-gray-600">
          Upload the monthly export from the fingerprint machine. Existing employees only get this month&apos;s
          attendance added. You review everything before it is saved.
        </p>
      </div>

      {/* Step 1: file + month */}
      <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4 sm:p-6 mb-6 space-y-4">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-sm text-gray-600 mb-1">File (.xls, .xlsx or .csv)</label>
            <input
              ref={fileInput}
              type="file"
              accept=".xls,.xlsx,.csv,.htm,.html,.xml,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={parsing || importing}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm"
            >
              <Upload className="w-4 h-4" />
              {parsing ? 'Reading…' : fileName ? 'Choose another file' : 'Choose file'}
            </button>
          </div>
          <div>
            <label className="block text-sm text-gray-600 mb-1">Month</label>
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            >
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm text-gray-600 mb-1">Year</label>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          {fileName && (
            <p className="text-sm text-gray-700 flex flex-wrap items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-green-600" />
              {fileName}
              {parsed && (
                <span className="text-gray-500">
                  · sheet “{parsed.sheetName}” · {parsed.rows.length} employees in file
                </span>
              )}
            </p>
          )}
        </div>

        {parsed && (
          <p className="text-xs text-gray-500">
            {parsed.month
              ? `Month detected in file: ${MONTHS[parsed.month - 1]} ${parsed.year}.`
              : 'Month not found in file — please check the month above.'}
          </p>
        )}
        {monthMismatch && (
          <p className="text-sm text-amber-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" /> Selected month differs from the month in the file.
          </p>
        )}
        {parseError && (
          <p className="text-sm text-red-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" /> {parseError}
          </p>
        )}

        <details className="text-xs text-gray-600">
          <summary className="cursor-pointer text-gray-700">Rules used</summary>
          <ul className="list-disc pl-5 mt-2 space-y-1">
            <li>File layout: a header row with an employee name column (code optional) and day columns 1 … 31.</li>
            <li>A = absent · WO / WO-I = week off · blank = no data (not counted).</li>
            <li>Two or more times in a cell → first is punch-in, last is punch-out.</li>
            <li>
              A single time from {formatTime12(LONE_PUNCH_OUT_FROM)} onward is treated as punch-out only (missed
              punch-in), so it is <b>not</b> counted as late.
            </li>
            <li>Late = punch-in after {formatTime12(LATE_AFTER)} ({formatTime12(LATE_AFTER)} itself is on time).</li>
            <li>{DELAYED_SALARY_MIN_LATE_DAYS} or more late days → Delayed Salary.</li>
            <li>Days before the employee&apos;s joining date and beyond the month end are ignored.</li>
            <li>Rows match by machine code (saved after first import), then by name (spaces/case ignored).</li>
          </ul>
        </details>
      </div>

      {result && (
        <div
          className={`rounded-lg border p-4 mb-6 text-sm ${
            result.errors.length
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-green-50 border-green-200 text-green-900'
          }`}
        >
          <p className="flex flex-wrap items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4" />
            Saved {MONTHS[month - 1]} {year}: {result.updated} employee(s) updated
            {result.created.length > 0 && `, ${result.created.length} new employee(s) added`}.
            <Link to="/reports" className="underline">
              View report
            </Link>
          </p>
          {result.created.length > 0 && <p className="mt-1">New: {result.created.join(', ')}</p>}
          {result.errors.length > 0 && (
            <ul className="list-disc pl-5 mt-2">
              {result.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {parsed && (
        <>
          {/* Company holidays detected in the file */}
          {detectedHolidays.length > 0 && (
            <div className="rounded-lg border border-gray-300 bg-white p-4 mb-4 text-sm text-gray-800">
              <p className="font-medium">Company holiday / closure detected</p>
              <p className="mt-1 text-gray-600">
                Almost everyone is marked absent on these days, so they are treated as holidays and{' '}
                <b>not counted as anyone&apos;s absence</b>. Untick a day if it was a normal working day.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {detectedHolidays.map((d) => {
                  const on = holidayDays.includes(d);
                  return (
                    <label
                      key={d}
                      className={`flex items-center gap-2 px-3 py-1 rounded-full border cursor-pointer ${
                        on ? 'bg-gray-100 border-gray-400' : 'bg-white border-gray-200 text-gray-500'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) =>
                          setHolidayDays((prev) =>
                            e.target.checked ? [...prev, d].sort((a, b) => a - b) : prev.filter((x) => x !== d)
                          )
                        }
                      />
                      {d} {MONTHS[month - 1].slice(0, 3)} {on ? '· holiday' : '· counted as absent'}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 2: review summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
            <div className="rounded-lg border border-green-200 bg-green-50 p-3 flex items-center gap-3">
              <Users className="w-5 h-5 text-green-700" />
              <div>
                <p className="text-xl text-green-800">{updateRows.length}</p>
                <p className="text-xs text-green-800">Existing employees — attendance will be added</p>
              </div>
            </div>
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 flex items-center gap-3">
              <UserPlus className="w-5 h-5 text-blue-700" />
              <div>
                <p className="text-xl text-blue-800">{newRows.length}</p>
                <p className="text-xs text-blue-800">New employees — will be created</p>
              </div>
            </div>
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 flex items-center gap-3">
              <SkipForward className="w-5 h-5 text-gray-600" />
              <div>
                <p className="text-xl text-gray-800">{skipRows.length}</p>
                <p className="text-xs text-gray-700">Skipped — not saved</p>
              </div>
            </div>
          </div>

          {/* Guard: nothing to match against → almost certainly wrong/empty database */}
          {employees.length === 0 && (
            <div className="rounded-lg border border-red-300 bg-red-50 p-4 mb-4 text-sm text-red-900">
              <p className="font-medium flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                The app has no employees loaded, so none of the {parsed.rows.length} names can be matched.
              </p>
              <p className="mt-1">
                This usually means the app is connected to the wrong (empty) database, or you are logged in to the
                other payroll mode. Check the connection before importing — adding everyone as new would create
                duplicates.
              </p>
            </div>
          )}

          {/* Names spelled differently from an existing employee */}
          {likelyExisting.length > 0 && employees.length > 0 && (
            <div className="rounded-lg border border-blue-300 bg-blue-50 p-4 mb-4 text-sm text-blue-900">
              <p className="font-medium flex items-center gap-2">
                <Users className="w-4 h-4" />
                {likelyExisting.length} name(s) look like existing employees with a different spelling:
              </p>
              <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1">
                {likelyExisting.map((i) => (
                  <li key={i} className={choice[i] === likelyMatch[i] ? 'text-green-800' : ''}>
                    {choice[i] === likelyMatch[i] ? '✓ ' : ''}
                    <b>{parsed.rows[i].name}</b> → {employeeById.get(likelyMatch[i])?.name}
                  </li>
                ))}
              </ul>
              {allLinked ? (
                <p className="mt-3 text-green-800">
                  Linked. Their attendance will be added to these existing employees. The machine code is
                  remembered, so next month they match automatically.
                </p>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={linkAllLikely}
                    className="px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Link all {likelyExisting.length} to these employees
                  </button>
                  <span className="text-blue-800">or check each row below (“Did you mean … ? Use”).</span>
                </div>
              )}
            </div>
          )}

          {/* Ask about names that are really not in the app */}
          {trulyNew.length > 0 && employees.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 mb-4 text-sm text-amber-900">
              <p className="font-medium flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                {trulyNew.length} name(s) in this file are not in the app:
              </p>
              <p className="mt-1">
                {trulyNew.map((i) => parsed.rows[i].name || `row ${parsed.rows[i].rowNumber}`).join(', ')}
              </p>
              {addNewAnswer === null ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span>Do you want to add them as new employees?</span>
                  <button
                    type="button"
                    onClick={() => answerAddNew(true)}
                    className="px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Yes, add as new
                  </button>
                  <button
                    type="button"
                    onClick={() => answerAddNew(false)}
                    className="px-3 py-1.5 border border-amber-400 rounded-lg hover:bg-amber-100"
                  >
                    No, I&apos;ll check manually
                  </button>
                </div>
              ) : addNewAnswer ? (
                <p className="mt-2">
                  Marked as <b>new</b>. Enter the monthly salary for each below. If one is really an existing
                  employee (spelling differs), choose them from the dropdown instead.
                </p>
              ) : (
                <p className="mt-2">
                  These rows are <b>skipped</b>. For each one you can pick the matching employee from the dropdown, or
                  choose “Add as new employee”.
                </p>
              )}
            </div>
          )}

          {/* Step 3: row-by-row review */}
          <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-gray-700">
                Review each row, then save.
                {duplicateIds.size > 0 && (
                  <span className="text-red-700"> · Same employee chosen for more than one row.</span>
                )}
                {newNameProblems.size > 0 && (
                  <span className="text-red-700"> · Fix the new-employee rows marked in red.</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={addAbsentAsLeave}
                    onChange={(e) => setAddAbsentAsLeave(e.target.checked)}
                  />
                  Add absent days as leave (Absent Days and salary follow the machine)
                </label>
                <button
                  type="button"
                  onClick={() => void handleImport()}
                  disabled={importing || !canImport}
                  className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 text-sm"
                >
                  {importing ? 'Saving…' : `Review & save ${MONTHS[month - 1]} ${year}`}
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs text-gray-600 uppercase">
                  <tr>
                    <th className="px-3 py-2 text-left">Code</th>
                    <th className="px-3 py-2 text-left">Name in file</th>
                    <th className="px-3 py-2 text-left">Action</th>
                    <th className="px-3 py-2 text-center">Present</th>
                    <th className="px-3 py-2 text-center">Week off</th>
                    <th className="px-3 py-2 text-center">Absent</th>
                    <th className="px-3 py-2 text-center">On time</th>
                    <th className="px-3 py-2 text-center">Late</th>
                    <th className="px-3 py-2 text-center">No punch-in</th>
                    <th className="px-3 py-2 text-center">Avg in / out</th>
                    <th className="px-3 py-2 text-center">Salary status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {previewRows.map(({ i, row, isNew, emp, summary, existing, suggestion, firstPunch }) => {
                    const dup = emp && duplicateIds.has(emp.id);
                    const problem = newNameProblems.get(i);
                    const rowCls = dup || problem ? 'bg-red-50' : isNew ? 'bg-blue-50/50' : !emp ? 'bg-gray-50' : '';
                    return (
                      <tr key={row.rowNumber} className={`${rowCls} align-top`}>
                        <td className="px-3 py-2 text-gray-600">{row.code || '—'}</td>
                        <td className="px-3 py-2 text-gray-900 whitespace-nowrap">{row.name || '—'}</td>
                        <td className="px-3 py-2 min-w-[14rem]">
                          <select
                            value={choice[i] ?? SKIP}
                            onChange={(e) => setRowChoice(i, e.target.value)}
                            className={`w-full px-2 py-1 border rounded text-sm ${
                              dup ? 'border-red-400' : 'border-gray-300'
                            }`}
                          >
                            <option value={SKIP}>— Skip this row —</option>
                            <option value={NEW}>➕ Add as new employee</option>
                            <optgroup label="Existing employees">
                              {sortedEmployees.map((e) => (
                                <option key={e.id} value={e.id}>
                                  {e.name}
                                </option>
                              ))}
                            </optgroup>
                          </select>

                          <div className="mt-1 text-xs space-y-1">
                            {emp && emp.id === autoIds[i] && (
                              <p className="text-green-700">
                                Existing employee (matched by {autoMatch[i]}) — attendance will be added
                              </p>
                            )}
                            {emp && emp.id !== autoIds[i] && (
                              <p className="text-green-700">Existing employee (chosen by you)</p>
                            )}
                            {existing && <p className="text-gray-500">Replaces earlier import for this month</p>}
                            {!emp && !isNew && <p className="text-gray-500">Not saved</p>}
                            {suggestion && choice[i] !== suggestion.id && (
                              <p className="text-amber-800">
                                Did you mean <b>{suggestion.name}</b>?{' '}
                                <button
                                  type="button"
                                  className="underline"
                                  onClick={() => setRowChoice(i, suggestion.id)}
                                >
                                  Use
                                </button>
                              </p>
                            )}
                          </div>

                          {isNew && (
                            <div className="mt-2 space-y-1.5">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                placeholder="Monthly salary (₹)"
                                value={newInfo[i]?.salary ?? ''}
                                onChange={(e) => setRowNewInfo(i, { salary: e.target.value })}
                                className="w-full px-2 py-1 border border-gray-300 rounded text-sm"
                              />
                              <div className="flex items-center gap-1">
                                <input
                                  type="date"
                                  value={newInfo[i]?.dateOfJoining ?? ''}
                                  onChange={(e) => setRowNewInfo(i, { dateOfJoining: e.target.value })}
                                  className="w-full px-2 py-1 border border-gray-300 rounded text-sm"
                                  title="Date of joining (optional)"
                                />
                              </div>
                              <p className="text-xs text-gray-500">
                                Joining date optional.
                                {firstPunch && !newInfo[i]?.dateOfJoining && (
                                  <>
                                    {' '}
                                    First punch: {firstPunch} {MONTHS[month - 1].slice(0, 3)}.{' '}
                                    <button
                                      type="button"
                                      className="underline"
                                      onClick={() =>
                                        setRowNewInfo(i, {
                                          dateOfJoining: `${year}-${String(month).padStart(2, '0')}-${String(firstPunch).padStart(2, '0')}`,
                                        })
                                      }
                                    >
                                      Use as joining date
                                    </button>
                                  </>
                                )}
                              </p>
                              {problem && <p className="text-xs text-red-700">{problem}</p>}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center">{summary.present}</td>
                        <td className="px-3 py-2 text-center">{summary.weekOff}</td>
                        <td className="px-3 py-2 text-center text-red-600">{summary.absent}</td>
                        <td className="px-3 py-2 text-center text-green-700">{summary.onTime}</td>
                        <td className="px-3 py-2 text-center text-orange-700">{summary.late}</td>
                        <td className="px-3 py-2 text-center text-gray-500">{summary.missingIn || ''}</td>
                        <td className="px-3 py-2 text-center whitespace-nowrap text-gray-700">
                          {formatTime12(summary.avgIn)} / {formatTime12(summary.avgOut)}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {summary.delayedSalary ? (
                            <span className="text-xs font-semibold text-red-700">DELAYED</span>
                          ) : (
                            <span className="text-xs text-gray-500">Normal</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
