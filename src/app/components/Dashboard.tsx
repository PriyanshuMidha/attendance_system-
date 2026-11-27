import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import {
  useEmployees,
  consecutiveHolidaysFrom,
  type LeaveType,
} from '../context/EmployeeContext';
import { useViewMonth } from '../context/ViewMonthContext';
import { useAuth } from '../context/AuthContext';
import { Calendar, Plus, Search, UserCircle, X } from 'lucide-react';
import { formatInr } from '../../lib/formatInr';

const MONTH_OPTIONS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

function formatDayValue(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export const Dashboard = () => {
  const {
    employees,
    loading,
    addHoliday,
    calculateSalary,
    patchMonthDaysOnTime,
    patchMonthExtraWork,
    patchMonthAdvance,
  } = useEmployees();
  const { month: viewMonth, year: viewYear, setViewMonthYear } = useViewMonth();
  const { authMode } = useAuth();
  const navigate = useNavigate();
  const [selectedEmployee, setSelectedEmployee] = useState<string | null>(null);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayDayCount, setHolidayDayCount] = useState('1');
  const [holidayLeaveType, setHolidayLeaveType] = useState<LeaveType>('full');
  const [leaveHolidayNoDeduction, setLeaveHolidayNoDeduction] = useState(false);
  const [daysOnTimeDraft, setDaysOnTimeDraft] = useState('');
  const [extraFullDaysDraft, setExtraFullDaysDraft] = useState('0');
  const [extraHalfDaysDraft, setExtraHalfDaysDraft] = useState('0');
  const [advanceDraft, setAdvanceDraft] = useState('0');
  const [searchQuery, setSearchQuery] = useState('');
  const isEnhancedMode = authMode === 'enhanced';

  const yearNow = new Date().getFullYear();
  const yearOptions = Array.from({ length: 14 }, (_, i) => yearNow + 1 - i);

  const selectedEmp = selectedEmployee
    ? employees.find((e) => e.id === selectedEmployee)
    : undefined;
  const selectedLeaveKey =
    selectedEmp?.holidays
      .filter((h) => h.month === viewMonth && h.year === viewYear)
      .map((h) => `${h.date}:${h.excludeFromDeduction ? 1 : 0}:${h.leaveType ?? 'full'}`)
      .join('|') ?? '';
  const selectedDotKey =
    selectedEmp?.monthlyDaysOnTime
      ?.map((e) => `${e.month}-${e.year}-${e.daysOnTime}`)
      .sort()
      .join('|') ?? '';
  const selectedExtraWorkKey =
    selectedEmp?.monthlyExtraWork
      ?.map((e) => `${e.month}-${e.year}-${e.extraFullDays}-${e.extraHalfDays}`)
      .sort()
      .join('|') ?? '';
  const selectedAdvanceKey =
    selectedEmp?.monthlyAdvances
      ?.map((e) => `${e.month}-${e.year}-${e.amount}`)
      .sort()
      .join('|') ?? '';

  useEffect(() => {
    if (!selectedEmployee) return;
    const emp = employees.find((e) => e.id === selectedEmployee);
    if (!emp) return;
    const totalLeave = emp.holidays
      .filter((h) => h.month === viewMonth && h.year === viewYear)
      .reduce((sum, h) => sum + (isEnhancedMode && h.leaveType === 'half' ? 0.5 : 1), 0);
    const computed = 30 - totalLeave;
    const o = emp.monthlyDaysOnTime?.find(
      (e) => e.month === viewMonth && e.year === viewYear
    );
    const shown =
      o != null && Number.isFinite(o.daysOnTime)
        ? Math.min(30, Math.max(0, o.daysOnTime))
        : computed;
    setDaysOnTimeDraft(String(shown));
    const extraEntry = emp.monthlyExtraWork?.find(
      (e) => e.month === viewMonth && e.year === viewYear
    );
    setExtraFullDaysDraft(String(extraEntry?.extraFullDays ?? 0));
    setExtraHalfDaysDraft(String(extraEntry?.extraHalfDays ?? 0));
    const advanceEntry = emp.monthlyAdvances?.find(
      (e) => e.month === viewMonth && e.year === viewYear
    );
    setAdvanceDraft(String(advanceEntry?.amount ?? 0));
  }, [selectedEmployee, employees, viewMonth, viewYear, selectedLeaveKey, selectedDotKey, selectedExtraWorkKey, selectedAdvanceKey, isEnhancedMode]);

  const getDaysOnTimeValue = () => {
    const n = Number(daysOnTimeDraft);
    if (!Number.isFinite(n) || n < 0 || n > 30) return null;
    return n;
  };

  const handleResetDaysOnTime = async (employeeId: string) => {
    try {
      await patchMonthDaysOnTime(employeeId, viewMonth, viewYear, { clear: true });
    } catch {
      /* error shown in layout */
    }
  };

  const getExtraWorkValues = () => {
    const extraFullDays = Number(extraFullDaysDraft);
    const extraHalfDays = Number(extraHalfDaysDraft);
    if (
      !Number.isFinite(extraFullDays) ||
      !Number.isFinite(extraHalfDays) ||
      extraFullDays < 0 ||
      extraHalfDays < 0
    ) {
      return null;
    }
    return { extraFullDays, extraHalfDays };
  };

  const getAdvanceValue = () => {
    const amount = Number(advanceDraft);
    if (!Number.isFinite(amount) || amount < 0) return null;
    return amount;
  };

  const handleResetExtraWork = async (employeeId: string) => {
    try {
      await patchMonthExtraWork(employeeId, viewMonth, viewYear, { clear: true });
    } catch {
      /* error shown in layout */
    }
  };

  const handleResetAdvance = async (employeeId: string) => {
    try {
      await patchMonthAdvance(employeeId, viewMonth, viewYear, { clear: true });
    } catch {
      /* error shown in layout */
    }
  };

  const handleSaveAll = async (employeeId: string) => {
    const daysValue = getDaysOnTimeValue();
    if (daysValue == null) {
      alert('Enter days on time between 0 and 30');
      return;
    }

    const extraWorkValues = getExtraWorkValues();
    if (extraWorkValues == null) {
      alert('Enter extra work as 0 or more');
      return;
    }

    const advanceValue = getAdvanceValue();
    if (advanceValue == null) {
      alert('Enter advance paid as 0 or more');
      return;
    }

    let leaveDays: ReturnType<typeof consecutiveHolidaysFrom> = [];
    if (holidayDate) {
      const count = Math.max(1, parseInt(holidayDayCount, 10) || 1);
      leaveDays = consecutiveHolidaysFrom(holidayDate, count, {
        excludeFromDeduction: leaveHolidayNoDeduction,
        leaveType: isEnhancedMode ? holidayLeaveType : 'full',
      });
      if (leaveDays.length === 0) {
        alert('Invalid leave start date');
        return;
      }
    }

    try {
      await patchMonthDaysOnTime(employeeId, viewMonth, viewYear, { daysOnTime: daysValue });
      await patchMonthExtraWork(employeeId, viewMonth, viewYear, extraWorkValues);
      await patchMonthAdvance(employeeId, viewMonth, viewYear, { amount: advanceValue });
      for (const h of leaveDays) {
        await addHoliday(employeeId, h);
      }
      setSelectedEmployee(null);
      setHolidayDate('');
      setHolidayDayCount('1');
      setHolidayLeaveType('full');
      setLeaveHolidayNoDeduction(false);
      setAdvanceDraft('0');
    } catch {
      /* error shown in layout */
    }
  };

  const payrollLabel =
    MONTH_OPTIONS.find((m) => m.value === viewMonth)?.label ?? '';
  const headerDateLine = `${payrollLabel} ${viewYear}`;
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredEmployees = normalizedSearch
    ? employees.filter((employee) =>
        employee.name.toLowerCase().includes(normalizedSearch)
      )
    : employees;

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-start mb-6">
        <div>
          <h2 className="text-2xl text-gray-900 mb-1">Employee Dashboard</h2>
          <p className="text-sm text-gray-600 mb-3">{headerDateLine}</p>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Payroll month</label>
              <select
                value={viewMonth}
                onChange={(e) => setViewMonthYear(Number(e.target.value), viewYear)}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Year</label>
              <select
                value={viewYear}
                onChange={(e) => setViewMonthYear(viewMonth, Number(e.target.value))}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="text-xs text-gray-500 mt-2 max-w-xl">
            Card totals use this month. Open a card, fill what you want to change, then use one save button at the bottom.
          </p>
        </div>
        <button
          onClick={() => navigate('/add')}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors shrink-0"
        >
          <Plus className="w-5 h-5" />
          Add Employee
        </button>
      </div>

      {loading && employees.length === 0 ? (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-12 text-center text-gray-600">
          Loading employees…
        </div>
      ) : employees.length === 0 ? (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-12 text-center">
          <UserCircle className="w-16 h-16 text-gray-300 mx-auto mb-4" />
          <h3 className="text-lg text-gray-900 mb-2">No employees yet</h3>
          <p className="text-gray-600 mb-4">Get started by adding your first employee</p>
          <button
            onClick={() => navigate('/add')}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            Add Employee
          </button>
        </div>
      ) : (
        <>
          <div className="mb-5">
            <label className="block text-xs text-gray-500 mb-1">Search employee by name</label>
            <div className="relative max-w-xl">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSelectedEmployee(null);
                }}
                placeholder="Search by name"
                className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-10 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedEmployee(null);
                  }}
                  className="absolute right-2 top-1/2 rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 -translate-y-1/2"
                  title="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <p className="mt-2 text-xs text-gray-500">
              Showing {filteredEmployees.length} of {employees.length} employees
            </p>
          </div>

          {filteredEmployees.length === 0 ? (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-12 text-center">
              <Search className="w-12 h-12 text-gray-300 mx-auto mb-4" />
              <h3 className="text-lg text-gray-900 mb-2">No employee found</h3>
              <p className="text-gray-600">Try another name.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredEmployees.map((employee) => {
                const salaryData = calculateSalary(employee, viewMonth, viewYear);
                return (
                  <div
                    key={employee.id}
                    className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 hover:shadow-md transition-shadow"
                  >
                <div
                  onClick={() => navigate(`/employee/${employee.id}`)}
                  className="cursor-pointer mb-4"
                >
                  <h3 className="text-lg text-gray-900 mb-2">{employee.name}</h3>
                  <p className="text-sm text-gray-600 mb-4">
                    {employee.phone?.trim()
                      ? `📞 ${employee.phone}`
                      : <span className="text-gray-400">No phone on file</span>}
                  </p>

                  <div className="space-y-2 mb-4">
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-gray-600">Absent Days:</span>
                      <span className="text-xl text-red-600">{formatDayValue(salaryData.absentDays)}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-gray-600">Days On Time:</span>
                      <span className="text-xl text-green-600">{formatDayValue(salaryData.daysOnTime)}</span>
                    </div>
                    {salaryData.lateDays != null && (
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-gray-600">Late Days:</span>
                        <span className="flex items-center gap-2">
                          {salaryData.delayedSalary && (
                            <span className="text-[10px] font-semibold uppercase tracking-wide bg-red-100 text-red-700 px-1.5 py-0.5 rounded">
                              Delayed salary
                            </span>
                          )}
                          <span className="text-xl text-orange-600">{salaryData.lateDays}</span>
                        </span>
                      </div>
                    )}
                    {isEnhancedMode && (
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-gray-600">Extra Pay:</span>
                        <span className="text-base text-blue-700">₹{formatInr(salaryData.extraPay)}</span>
                      </div>
                    )}
                    {isEnhancedMode && (
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-gray-600">Deduction:</span>
                        <span className="text-base text-red-600">-₹{formatInr(salaryData.deduction)}</span>
                      </div>
                    )}
                    {salaryData.advanceDeduction > 0 && (
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-gray-600">Advance paid:</span>
                        <span className="text-base text-orange-700">-₹{formatInr(salaryData.advanceDeduction)}</span>
                      </div>
                    )}
                    {isEnhancedMode && (
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-gray-600">Daily Rate:</span>
                        <span className="text-base text-gray-900">₹{formatInr(salaryData.dailyRate)}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-gray-600">Salary ({payrollLabel}):</span>
                      <span className="text-base text-gray-900">₹{formatInr(salaryData.finalSalary)}</span>
                    </div>
                  </div>
                </div>

                {selectedEmployee === employee.id ? (
                  <div className="space-y-3 pt-4 border-t border-gray-200">
                    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-2">
                      <p className="text-xs font-medium text-gray-700">Days on time ({payrollLabel})</p>
                      <p className="text-xs text-gray-500">
                        Display only — salary still follows holidays. Calculated:{' '}
                        {formatDayValue(
                          calculateSalary(employee, viewMonth, viewYear).daysOnTime
                        )}
                        {employee.monthlyDaysOnTime?.some(
                          (e) => e.month === viewMonth && e.year === viewYear
                        )
                          ? ' · override saved'
                          : ''}
                      </p>
                      <p className="text-xs text-gray-500">Changes save with the main button at the bottom.</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={30}
                          step={0.5}
                          value={daysOnTimeDraft}
                          onChange={(e) => setDaysOnTimeDraft(e.target.value)}
                          className="w-20 px-2 py-1.5 border border-gray-300 rounded-lg text-sm text-green-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        {employee.monthlyDaysOnTime?.some(
                          (e) => e.month === viewMonth && e.year === viewYear
                        ) && (
                          <button
                            type="button"
                            onClick={() => void handleResetDaysOnTime(employee.id)}
                            className="px-3 py-1.5 text-xs border border-gray-300 text-gray-700 rounded-lg hover:bg-white"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-gray-500">
                      Start date plus number of days adds consecutive leave entries. Check &quot;Leave holiday&quot; to
                      record leave without salary deduction.
                    </p>
                    {isEnhancedMode && (
                      <div>
                        <label className="block text-xs text-gray-500 mb-1">Leave type</label>
                        <select
                          value={holidayLeaveType}
                          onChange={(e) => setHolidayLeaveType(e.target.value as LeaveType)}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          <option value="full">Full day</option>
                          <option value="half">Half day</option>
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Leave start date</label>
                      <input
                        type="date"
                        value={holidayDate}
                        onChange={(e) => setHolidayDate(e.target.value)}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Number of days</label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={holidayDayCount}
                        onChange={(e) => setHolidayDayCount(e.target.value)}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={leaveHolidayNoDeduction}
                        onChange={(e) => setLeaveHolidayNoDeduction(e.target.checked)}
                        className="rounded border-gray-300"
                      />
                      Leave holiday (no salary deduction)
                    </label>
                    <div className="rounded-lg border border-orange-100 bg-orange-50 p-3 space-y-2">
                      <p className="text-xs font-medium text-orange-900">Advance paid ({payrollLabel})</p>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={advanceDraft}
                        onChange={(e) => setAdvanceDraft(e.target.value)}
                        className="w-full px-3 py-2 border border-orange-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <p className="text-xs text-orange-800">This amount is deducted from the final salary.</p>
                      {employee.monthlyAdvances?.some(
                        (e) => e.month === viewMonth && e.year === viewYear
                      ) && (
                        <button
                          type="button"
                          onClick={() => void handleResetAdvance(employee.id)}
                          className="w-full sm:w-auto px-3 py-2 text-sm border border-orange-200 text-orange-800 rounded-lg hover:bg-white"
                        >
                          Reset advance
                        </button>
                      )}
                    </div>
                    {isEnhancedMode && (
                      <div className="rounded-lg border border-blue-100 bg-blue-50 p-3 space-y-2">
                        <p className="text-xs font-medium text-blue-900">Extra work ({payrollLabel})</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-xs text-blue-800 mb-1">Extra full days</label>
                            <input
                              type="number"
                              min={0}
                              step={0.5}
                              value={extraFullDaysDraft}
                              onChange={(e) => setExtraFullDaysDraft(e.target.value)}
                              className="w-full px-3 py-2 border border-blue-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-blue-800 mb-1">Extra half days</label>
                            <input
                              type="number"
                              min={0}
                              step={0.5}
                              value={extraHalfDaysDraft}
                              onChange={(e) => setExtraHalfDaysDraft(e.target.value)}
                              className="w-full px-3 py-2 border border-blue-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                        </div>
                        <p className="text-xs text-blue-800">Changes save with the main button at the bottom.</p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          {employee.monthlyExtraWork?.some(
                            (e) => e.month === viewMonth && e.year === viewYear
                          ) && (
                            <button
                              type="button"
                              onClick={() => void handleResetExtraWork(employee.id)}
                              className="w-full sm:w-auto px-3 py-2 text-sm border border-blue-200 text-blue-800 rounded-lg hover:bg-white"
                            >
                              Reset extra work
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    <div className="flex gap-2">
                      <button
                        onClick={() => void handleSaveAll(employee.id)}
                        className="flex-1 px-3 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
                      >
                        Save all
                      </button>
                      <button
                        onClick={() => {
                          setSelectedEmployee(null);
                          setHolidayDate('');
                          setHolidayDayCount('1');
                          setHolidayLeaveType('full');
                          setLeaveHolidayNoDeduction(false);
                          setAdvanceDraft('0');
                        }}
                        className="flex-1 px-3 py-2 bg-gray-200 text-gray-700 text-sm rounded-lg hover:bg-gray-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => {
                      setSelectedEmployee(employee.id);
                      setHolidayDayCount('1');
                      setHolidayLeaveType('full');
                      setLeaveHolidayNoDeduction(false);
                    }}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors"
                  >
                    <Calendar className="w-4 h-4" />
                    Add Holiday
                  </button>
                )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
