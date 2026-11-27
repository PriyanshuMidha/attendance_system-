import { Download, Printer, FileText } from 'lucide-react';
import { useEmployees, type Employee } from '../context/EmployeeContext';
import { useAuth } from '../context/AuthContext';
import { formatInr } from '../../lib/formatInr';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type MonthLine = {
  month: number;
  baseSalary: number;
  absentDays: number;
  daysOnTime: number;
  lateDays: number | null;
  delayedSalary: boolean;
  deduction: number;
  extraPay: number;
  advanceDeduction: number;
  finalSalary: number;
};

type YearRow = {
  id: string;
  name: string;
  phone?: string;
  months: MonthLine[];
  monthsCounted: number;
  baseSalary: number;
  absentDays: number;
  daysOnTime: number;
  /** null when no fingerprint data in any month of the year */
  lateDays: number | null;
  delayedMonths: number;
  deduction: number;
  extraPay: number;
  advanceDeduction: number;
  finalSalary: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function formatDays(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function csvEscape(value: string | number) {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Months of `year` that count for this employee: from the joining month (if they joined that year)
 * up to the current month (if `year` is the current year). Earlier/later years: none / all 12.
 */
function monthsInScope(employee: Employee, year: number): number[] {
  const now = new Date();
  let first = 1;
  let last = 12;
  if (year > now.getFullYear()) return [];
  if (year === now.getFullYear()) last = now.getMonth() + 1;
  const m = employee.dateOfJoining ? /^(\d{4})-(\d{2})/.exec(employee.dateOfJoining) : null;
  if (m) {
    const jy = Number(m[1]);
    const jm = Number(m[2]);
    if (jy > year) return [];
    if (jy === year) first = jm;
  }
  const out: number[] = [];
  for (let i = first; i <= last; i++) out.push(i);
  return out;
}

export const YearlyReport = ({ year }: { year: number }) => {
  const { employees, calculateSalary } = useEmployees();
  const { authMode } = useAuth();
  const isEnhancedMode = authMode === 'enhanced';

  const rows: YearRow[] = employees
    .map((employee) => {
      const months: MonthLine[] = monthsInScope(employee, year).map((month) => {
        const s = calculateSalary(employee, month, year);
        return {
          month,
          baseSalary: s.baseSalary,
          absentDays: s.absentDays,
          daysOnTime: s.daysOnTime,
          lateDays: s.lateDays,
          delayedSalary: s.delayedSalary,
          deduction: s.deduction,
          extraPay: s.extraPay,
          advanceDeduction: s.advanceDeduction,
          finalSalary: s.finalSalary,
        };
      });
      const sum = (f: (m: MonthLine) => number) => round2(months.reduce((a, m) => a + f(m), 0));
      const lateMonths = months.filter((m) => m.lateDays != null);
      return {
        id: employee.id,
        name: employee.name,
        phone: employee.phone,
        months,
        monthsCounted: months.length,
        baseSalary: sum((m) => m.baseSalary),
        absentDays: sum((m) => m.absentDays),
        daysOnTime: sum((m) => m.daysOnTime),
        lateDays: lateMonths.length ? lateMonths.reduce((a, m) => a + (m.lateDays ?? 0), 0) : null,
        delayedMonths: months.filter((m) => m.delayedSalary).length,
        deduction: sum((m) => m.deduction),
        extraPay: sum((m) => m.extraPay),
        advanceDeduction: sum((m) => m.advanceDeduction),
        finalSalary: sum((m) => m.finalSalary),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const total = (f: (r: YearRow) => number) => round2(rows.reduce((a, r) => a + f(r), 0));
  const totals = {
    base: total((r) => r.baseSalary),
    deduction: total((r) => r.deduction),
    extraPay: total((r) => r.extraPay),
    advance: total((r) => r.advanceDeduction),
    final: total((r) => r.finalSalary),
  };

  const download = (content: string, type: string, ext: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yearly-salary-report-${year}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCSV = () => {
    const summaryHeaders = [
      'Employee Name', 'Phone', 'Months', 'Total Base Salary', 'Absent Days', 'Days On Time',
      'Late Days', 'Delayed Salary Months', 'Total Deduction',
      ...(isEnhancedMode ? ['Total Extra Pay'] : []),
      'Total Advance', 'Total Final Salary',
    ];
    const summary = rows.map((r) => [
      r.name, r.phone ?? '', r.monthsCounted, r.baseSalary, r.absentDays, r.daysOnTime,
      r.lateDays ?? '', r.delayedMonths, r.deduction,
      ...(isEnhancedMode ? [r.extraPay] : []),
      r.advanceDeduction, r.finalSalary,
    ]);
    const totalRow = [
      'TOTAL', '', '', totals.base, '', '', '', '', totals.deduction,
      ...(isEnhancedMode ? [totals.extraPay] : []),
      totals.advance, totals.final,
    ];
    const detailHeaders = [
      'Employee Name', 'Month', 'Base Salary', 'Absent Days', 'Days On Time', 'Late Days',
      'Salary Status', 'Deduction', ...(isEnhancedMode ? ['Extra Pay'] : []), 'Advance', 'Final Salary',
    ];
    const detail = rows.flatMap((r) =>
      r.months.map((m) => [
        r.name, `${MONTH_SHORT[m.month - 1]} ${year}`, m.baseSalary, m.absentDays, m.daysOnTime,
        m.lateDays ?? '', m.lateDays == null ? '' : m.delayedSalary ? 'DELAYED SALARY' : 'NORMAL',
        m.deduction, ...(isEnhancedMode ? [m.extraPay] : []), m.advanceDeduction, m.finalSalary,
      ])
    );
    const line = (cells: (string | number)[]) => cells.map(csvEscape).join(',');
    const csv = [
      `Yearly Salary Report ${year}`,
      '',
      line(summaryHeaders),
      ...summary.map(line),
      line(totalRow),
      '',
      'Month-wise detail',
      line(detailHeaders),
      ...detail.map(line),
    ].join('\n');
    download(csv, 'text/csv;charset=utf-8', 'csv');
  };

  const buildHtml = () => {
    const extraTh = isEnhancedMode ? '<th>Extra Pay</th>' : '';
    const summaryRows = rows
      .map(
        (r) => `<tr>
  <td class="l">${escapeHtml(r.name)}</td><td>${r.monthsCounted}</td><td>₹${formatInr(r.baseSalary)}</td>
  <td>${formatDays(r.absentDays)}</td><td>${formatDays(r.daysOnTime)}</td><td>${r.lateDays ?? '—'}</td>
  <td class="${r.delayedMonths ? 'red' : ''}">${r.delayedMonths}</td><td class="red">-₹${formatInr(r.deduction)}</td>
  ${isEnhancedMode ? `<td>₹${formatInr(r.extraPay)}</td>` : ''}
  <td>-₹${formatInr(r.advanceDeduction)}</td><td class="b">₹${formatInr(r.finalSalary)}</td></tr>`
      )
      .join('');
    const detailBlocks = rows
      .map(
        (r) => `<section><h3>${escapeHtml(r.name)}</h3><table><thead><tr>
  <th class="l">Month</th><th>Base</th><th>Absent</th><th>On time</th><th>Late</th><th>Status</th><th>Deduction</th>${extraTh}<th>Advance</th><th>Final</th>
</tr></thead><tbody>${r.months
          .map(
            (m) => `<tr><td class="l">${MONTH_SHORT[m.month - 1]}</td><td>₹${formatInr(m.baseSalary)}</td>
  <td>${formatDays(m.absentDays)}</td><td>${formatDays(m.daysOnTime)}</td><td>${m.lateDays ?? '—'}</td>
  <td class="${m.delayedSalary ? 'red' : ''}">${m.lateDays == null ? '—' : m.delayedSalary ? 'DELAYED' : 'Normal'}</td>
  <td class="red">-₹${formatInr(m.deduction)}</td>${isEnhancedMode ? `<td>₹${formatInr(m.extraPay)}</td>` : ''}
  <td>-₹${formatInr(m.advanceDeduction)}</td><td class="b">₹${formatInr(m.finalSalary)}</td></tr>`
          )
          .join('')}</tbody></table></section>`
      )
      .join('');
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Yearly Salary Report ${year}</title>
<style>
  body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;padding:24px 16px;color:#111;background:#fff}
  h1{text-align:center;font-size:1.35rem;margin:0 0 4px} .sub{text-align:center;color:#555;margin:0 0 20px;font-size:.9rem}
  .wrap{overflow-x:auto} table{border-collapse:collapse;width:100%;font-size:.8rem;margin-bottom:16px}
  th,td{border:1px solid #d1d5db;padding:5px 7px;text-align:right;white-space:nowrap} th{background:#f3f4f6}
  .l{text-align:left} .red{color:#dc2626} .b{font-weight:700;color:#0d9488}
  tfoot td{font-weight:700;background:#f9fafb} h2{font-size:1rem;margin:24px 0 8px} h3{font-size:.9rem;margin:16px 0 6px}
  section{break-inside:avoid}
</style></head><body>
<h1>YEARLY SALARY REPORT</h1><p class="sub">January – December ${year}</p>
<div class="wrap"><table><thead><tr><th class="l">Employee</th><th>Months</th><th>Base</th><th>Absent</th><th>On time</th><th>Late</th><th>Delayed months</th><th>Deduction</th>${extraTh}<th>Advance</th><th>Final</th></tr></thead>
<tbody>${summaryRows}</tbody>
<tfoot><tr><td class="l">TOTAL</td><td></td><td>₹${formatInr(totals.base)}</td><td></td><td></td><td></td><td></td><td class="red">-₹${formatInr(totals.deduction)}</td>${isEnhancedMode ? `<td>₹${formatInr(totals.extraPay)}</td>` : ''}<td>-₹${formatInr(totals.advance)}</td><td class="b">₹${formatInr(totals.final)}</td></tr></tfoot>
</table></div>
<h2>Month-wise detail</h2><div class="wrap">${detailBlocks}</div>
<p class="sub" style="margin-top:24px;font-size:.75rem">Generated ${escapeHtml(new Date().toLocaleString())}</p>
</body></html>`;
  };

  const printReport = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(buildHtml());
    w.document.close();
    w.focus();
    w.print();
  };

  const cards = [
    { label: 'Total Base Salary', value: totals.base, cls: 'text-gray-900', bg: 'bg-blue-50', icon: 'text-blue-600' },
    { label: 'Total Deductions', value: totals.deduction, cls: 'text-red-600', bg: 'bg-red-50', icon: 'text-red-600' },
    ...(isEnhancedMode
      ? [{ label: 'Total Extra Pay', value: totals.extraPay, cls: 'text-blue-700', bg: 'bg-blue-50', icon: 'text-blue-600' }]
      : []),
    { label: 'Total Advance Paid', value: totals.advance, cls: 'text-orange-700', bg: 'bg-orange-50', icon: 'text-orange-600' },
    { label: 'Total Final Salary', value: totals.final, cls: 'text-teal-600', bg: 'bg-green-50', icon: 'text-green-600' },
  ];

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-6">
        <button
          type="button"
          onClick={downloadCSV}
          className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 text-sm"
        >
          <Download className="w-5 h-5 shrink-0" />
          Download yearly CSV
        </button>
        <button
          type="button"
          onClick={() => download(buildHtml(), 'text/html;charset=utf-8', 'html')}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm"
        >
          <Download className="w-5 h-5 shrink-0" />
          Download yearly report (HTML)
        </button>
        <button
          type="button"
          onClick={printReport}
          className="flex items-center gap-2 px-4 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-900 text-sm"
        >
          <Printer className="w-5 h-5 shrink-0" />
          Print / Save as PDF
        </button>
      </div>

      <div className={`grid grid-cols-1 sm:grid-cols-2 ${isEnhancedMode ? 'xl:grid-cols-5' : 'lg:grid-cols-4'} gap-4 mb-6`}>
        {cards.map((c) => (
          <div key={c.label} className="bg-white rounded-lg shadow-sm border border-gray-200 p-5">
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-lg ${c.bg}`}>
                <FileText className={`w-6 h-6 ${c.icon}`} />
              </div>
              <div>
                <p className="text-sm text-gray-600">{c.label}</p>
                <p className={`text-2xl ${c.cls}`}>₹{formatInr(c.value)}</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-12 text-center text-gray-600">
          No employees to report
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 bg-gray-50">
            <p className="text-sm font-medium text-gray-700">
              Yearly summary · {year} · tap a name to see month-wise detail
            </p>
            <p className="text-xs text-gray-500">
              Counts months from joining date up to the current month. Base salary uses each employee&apos;s current
              salary.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-600 uppercase">
                <tr>
                  <th className="px-4 py-3 text-left">Employee</th>
                  <th className="px-4 py-3 text-center">Months</th>
                  <th className="px-4 py-3 text-right">Base</th>
                  <th className="px-4 py-3 text-center">Absent</th>
                  <th className="px-4 py-3 text-center">On time</th>
                  <th className="px-4 py-3 text-center">Late</th>
                  <th className="px-4 py-3 text-center">Delayed months</th>
                  <th className="px-4 py-3 text-right">Deduction</th>
                  {isEnhancedMode && <th className="px-4 py-3 text-right">Extra Pay</th>}
                  <th className="px-4 py-3 text-right">Advance</th>
                  <th className="px-4 py-3 text-right">Final</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-gray-50 align-top">
                    <td className="px-4 py-3">
                      <details>
                        <summary className="cursor-pointer text-gray-900 whitespace-nowrap">{r.name}</summary>
                        <table className="mt-2 text-xs">
                          <tbody>
                            {r.months.map((m) => (
                              <tr key={m.month}>
                                <td className="pr-3 text-gray-600">{MONTH_SHORT[m.month - 1]}</td>
                                <td className="pr-3 text-red-600">-₹{formatInr(m.deduction)}</td>
                                <td className="pr-3 text-orange-700">{m.lateDays != null ? `${m.lateDays} late` : ''}</td>
                                <td className="pr-3 text-red-700 font-semibold">{m.delayedSalary ? 'DELAYED' : ''}</td>
                                <td className="text-teal-600">₹{formatInr(m.finalSalary)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </details>
                    </td>
                    <td className="px-4 py-3 text-center">{r.monthsCounted}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">₹{formatInr(r.baseSalary)}</td>
                    <td className="px-4 py-3 text-center text-red-600">{formatDays(r.absentDays)}</td>
                    <td className="px-4 py-3 text-center text-green-600">{formatDays(r.daysOnTime)}</td>
                    <td className="px-4 py-3 text-center text-orange-700">{r.lateDays ?? '—'}</td>
                    <td className={`px-4 py-3 text-center ${r.delayedMonths ? 'text-red-700 font-semibold' : 'text-gray-500'}`}>
                      {r.delayedMonths}
                    </td>
                    <td className="px-4 py-3 text-right text-red-600 whitespace-nowrap">₹{formatInr(r.deduction)}</td>
                    {isEnhancedMode && (
                      <td className="px-4 py-3 text-right text-blue-700 whitespace-nowrap">₹{formatInr(r.extraPay)}</td>
                    )}
                    <td className="px-4 py-3 text-right text-orange-700 whitespace-nowrap">₹{formatInr(r.advanceDeduction)}</td>
                    <td className="px-4 py-3 text-right text-teal-600 font-medium whitespace-nowrap">₹{formatInr(r.finalSalary)}</td>
                  </tr>
                ))}
                <tr className="bg-gray-50 font-medium">
                  <td className="px-4 py-3">TOTAL</td>
                  <td />
                  <td className="px-4 py-3 text-right whitespace-nowrap">₹{formatInr(totals.base)}</td>
                  <td />
                  <td />
                  <td />
                  <td />
                  <td className="px-4 py-3 text-right text-red-600 whitespace-nowrap">₹{formatInr(totals.deduction)}</td>
                  {isEnhancedMode && (
                    <td className="px-4 py-3 text-right text-blue-700 whitespace-nowrap">₹{formatInr(totals.extraPay)}</td>
                  )}
                  <td className="px-4 py-3 text-right text-orange-700 whitespace-nowrap">₹{formatInr(totals.advance)}</td>
                  <td className="px-4 py-3 text-right text-teal-600 whitespace-nowrap">₹{formatInr(totals.final)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
