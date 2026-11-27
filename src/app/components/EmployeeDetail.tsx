import { useState, useEffect, type ChangeEvent, type FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router';
import {
  useEmployees,
  holidayFromDateInput,
  consecutiveHolidaysFrom,
  type EmployeeUpdate,
  type LeaveType,
} from '../context/EmployeeContext';
import { useViewMonth, firstDayOfMonthIso } from '../context/ViewMonthContext';
import { useAuth } from '../context/AuthContext';
import {
  ArrowLeft,
  Calendar,
  Trash2,
  Phone,
  CreditCard,
  Plus,
  Pencil,
  Upload,
  UserX,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { formatInr } from '../../lib/formatInr';
import {
  DELAYED_SALARY_MIN_LATE_DAYS,
  LATE_AFTER,
  daysInMonth,
  formatTime12,
  isLate,
  summarizeAttendance,
} from '../../lib/biometric';

function formatHolidayLabel(isoDate: string) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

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

export const EmployeeDetail = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const {
    getEmployee,
    addHoliday,
    removeHoliday,
    patchHoliday,
    patchMonthDaysOnTime,
    patchMonthExtraWork,
    patchMonthAdvance,
    calculateSalary,
    updateEmployee,
    deleteEmployee,
    clearMonthAttendance,
  } = useEmployees();
  const { month: viewMonth, year: viewYear, setViewMonthYear } = useViewMonth();
  const { authMode } = useAuth();

  const [newHoliday, setNewHoliday] = useState('');
  const [newHolidayDayCount, setNewHolidayDayCount] = useState('1');
  const [newHolidayLeaveType, setNewHolidayLeaveType] = useState<LeaveType>('full');
  const [newLeaveHolidayNoDeduction, setNewLeaveHolidayNoDeduction] = useState(false);
  const [showAddHoliday, setShowAddHoliday] = useState(false);
  const [holidayMonth, setHolidayMonth] = useState(() => viewMonth);
  const [holidayYear, setHolidayYear] = useState(() => viewYear);
  const [editingLeaveDate, setEditingLeaveDate] = useState<string | null>(null);
  const [editLeaveDateInput, setEditLeaveDateInput] = useState('');

  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editSalary, setEditSalary] = useState('');
  const [editDateOfJoining, setEditDateOfJoining] = useState('');
  const [editAadharPhoto, setEditAadharPhoto] = useState<string | undefined>(undefined);
  const [removeAadhar, setRemoveAadhar] = useState(false);
  const [daysOnTimeDraft, setDaysOnTimeDraft] = useState('');
  const [extraFullDaysDraft, setExtraFullDaysDraft] = useState('0');
  const [extraHalfDaysDraft, setExtraHalfDaysDraft] = useState('0');
  const [advanceDraft, setAdvanceDraft] = useState('0');
  const isEnhancedMode = authMode === 'enhanced';

  const employee = getEmployee(id!);

  const leaveKeyForView =
    employee?.holidays
      .filter((h) => h.month === viewMonth && h.year === viewYear)
      .map((h) => `${h.date}:${h.excludeFromDeduction ? 1 : 0}:${h.leaveType ?? 'full'}`)
      .join('|') ?? '';
  const daysOnTimeStoreKey =
    employee?.monthlyDaysOnTime
      ?.map((e) => `${e.month}-${e.year}-${e.daysOnTime}`)
      .sort()
      .join('|') ?? '';
  const extraWorkStoreKey =
    employee?.monthlyExtraWork
      ?.map((e) => `${e.month}-${e.year}-${e.extraFullDays}-${e.extraHalfDays}`)
      .sort()
      .join('|') ?? '';
  const advanceStoreKey =
    employee?.monthlyAdvances
      ?.map((e) => `${e.month}-${e.year}-${e.amount}`)
      .sort()
      .join('|') ?? '';

  useEffect(() => {
    if (!employee) return;
    const totalLeave = employee.holidays
      .filter((h) => h.month === viewMonth && h.year === viewYear)
      .reduce((sum, h) => sum + (isEnhancedMode && h.leaveType === 'half' ? 0.5 : 1), 0);
    const att = employee.monthlyAttendance?.find(
      (e) => e.month === viewMonth && e.year === viewYear
    );
    const computed = att ? summarizeAttendance(att.days, viewMonth, viewYear).onTime : 30 - totalLeave;
    const o = employee.monthlyDaysOnTime?.find(
      (e) => e.month === viewMonth && e.year === viewYear
    );
    const shown =
      o != null && Number.isFinite(o.daysOnTime)
        ? Math.min(30, Math.max(0, o.daysOnTime))
        : computed;
    setDaysOnTimeDraft(String(shown));
    const extraEntry = employee.monthlyExtraWork?.find(
      (e) => e.month === viewMonth && e.year === viewYear
    );
    setExtraFullDaysDraft(String(extraEntry?.extraFullDays ?? 0));
    setExtraHalfDaysDraft(String(extraEntry?.extraHalfDays ?? 0));
    const advanceEntry = employee.monthlyAdvances?.find(
      (e) => e.month === viewMonth && e.year === viewYear
    );
    setAdvanceDraft(String(advanceEntry?.amount ?? 0));
  }, [employee, viewMonth, viewYear, leaveKeyForView, daysOnTimeStoreKey, extraWorkStoreKey, advanceStoreKey, isEnhancedMode]);

  useEffect(() => {
    setHolidayMonth(viewMonth);
    setHolidayYear(viewYear);
  }, [viewMonth, viewYear]);

  useEffect(() => {
    if (!employee || isEditing) return;
    setEditName(employee.name);
    setEditPhone(employee.phone ?? '');
    setEditSalary(String(employee.salary));
    setEditDateOfJoining(employee.dateOfJoining ?? '');
    setEditAadharPhoto(undefined);
    setRemoveAadhar(false);
  }, [employee, isEditing]);

  if (!employee) {
    return (
      <div className="text-center py-12">
        <h2 className="text-xl text-gray-900 mb-4">Employee not found</h2>
        <button
          onClick={() => navigate('/')}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg"
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  const startEditing = () => {
    setEditName(employee.name);
    setEditPhone(employee.phone ?? '');
    setEditSalary(String(employee.salary));
    setEditDateOfJoining(employee.dateOfJoining ?? '');
    setEditAadharPhoto(undefined);
    setRemoveAadhar(false);
    setIsEditing(true);
  };

  const cancelEditing = () => {
    setIsEditing(false);
    setEditAadharPhoto(undefined);
    setRemoveAadhar(false);
  };

  const handleEditImage = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setEditAadharPhoto(reader.result as string);
        setRemoveAadhar(false);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSaveEmployee = async (e: FormEvent) => {
    e.preventDefault();
    if (!editName.trim() || !editSalary) {
      alert('Please fill in name and salary');
      return;
    }
    const salaryNum = parseFloat(editSalary);
    if (Number.isNaN(salaryNum) || salaryNum < 0) {
      alert('Please enter a valid salary');
      return;
    }

    const updates: EmployeeUpdate = {
      name: editName.trim(),
      phone: editPhone.trim() || '',
      salary: salaryNum,
      dateOfJoining: editDateOfJoining || undefined,
    };

    if (removeAadhar) {
      updates.aadharPhoto = null;
    } else if (editAadharPhoto !== undefined) {
      updates.aadharPhoto = editAadharPhoto;
    }

    try {
      await updateEmployee(employee.id, updates);
      setIsEditing(false);
      setEditAadharPhoto(undefined);
      setRemoveAadhar(false);
    } catch {
      /* error shown in layout */
    }
  };

  const handleDeleteEmployee = async () => {
    if (
      !confirm(
        `Remove ${employee.name} from the active list? They will be hidden (soft deleted) and can be recovered later only from the database.`
      )
    ) {
      return;
    }
    try {
      await deleteEmployee(employee.id);
      navigate('/');
    } catch {
      /* error shown in layout */
    }
  };

  const currentMonthSalary = calculateSalary(employee, viewMonth, viewYear);
  const payrollMonthLabel = MONTH_OPTIONS.find((m) => m.value === viewMonth)?.label ?? '';

  const totalLeavesInView = employee.holidays.filter(
    (h) => h.month === viewMonth && h.year === viewYear
  ).reduce((sum, h) => sum + (isEnhancedMode && h.leaveType === 'half' ? 0.5 : 1), 0);
  const monthAttendance = employee.monthlyAttendance?.find(
    (e) => e.month === viewMonth && e.year === viewYear
  );
  const attendanceSummary = currentMonthSalary.attendance;
  const computedDaysOnTime = attendanceSummary ? attendanceSummary.onTime : 30 - totalLeavesInView;

  const handleClearAttendance = async () => {
    if (
      !window.confirm(
        `Remove fingerprint data for ${payrollMonthLabel} ${viewYear}? Leaves that the import created for this month are removed too.`
      )
    ) {
      return;
    }
    try {
      await clearMonthAttendance(employee.id, viewMonth, viewYear);
    } catch {
      /* error banner shown by context */
    }
  };
  const hasDaysOverride = Boolean(
    employee.monthlyDaysOnTime?.some((e) => e.month === viewMonth && e.year === viewYear)
  );
  const hasAdvance = Boolean(
    employee.monthlyAdvances?.some((e) => e.month === viewMonth && e.year === viewYear)
  );

  const handleSaveDaysOnTime = async () => {
    const n = Number(daysOnTimeDraft);
    if (!Number.isFinite(n) || n < 0 || n > 30) {
      alert('Enter days on time between 0 and 30');
      return;
    }
    try {
      await patchMonthDaysOnTime(employee.id, viewMonth, viewYear, { daysOnTime: n });
    } catch {
      /* error shown in layout */
    }
  };

  const handleResetDaysOnTime = async () => {
    try {
      await patchMonthDaysOnTime(employee.id, viewMonth, viewYear, { clear: true });
    } catch {
      /* error shown in layout */
    }
  };

  const handleSaveExtraWork = async () => {
    const extraFullDays = Number(extraFullDaysDraft);
    const extraHalfDays = Number(extraHalfDaysDraft);
    if (
      !Number.isFinite(extraFullDays) ||
      !Number.isFinite(extraHalfDays) ||
      extraFullDays < 0 ||
      extraHalfDays < 0
    ) {
      alert('Enter extra work as 0 or more');
      return;
    }
    try {
      await patchMonthExtraWork(employee.id, viewMonth, viewYear, {
        extraFullDays,
        extraHalfDays,
      });
    } catch {
      /* error shown in layout */
    }
  };

  const handleResetExtraWork = async () => {
    try {
      await patchMonthExtraWork(employee.id, viewMonth, viewYear, { clear: true });
    } catch {
      /* error shown in layout */
    }
  };

  const handleSaveAdvance = async () => {
    const amount = Number(advanceDraft);
    if (!Number.isFinite(amount) || amount < 0) {
      alert('Enter advance paid as 0 or more');
      return;
    }
    try {
      await patchMonthAdvance(employee.id, viewMonth, viewYear, { amount });
    } catch {
      /* error shown in layout */
    }
  };

  const handleResetAdvance = async () => {
    try {
      await patchMonthAdvance(employee.id, viewMonth, viewYear, { clear: true });
    } catch {
      /* error shown in layout */
    }
  };

  const monthlyAnalysis = Array.from({ length: 12 }, (_, i) => {
    const month = i + 1;
    const monthHolidays = employee.holidays.filter(
      (h) => h.month === month && h.year === viewYear
    ).length;
    return {
      month: new Date(viewYear, i).toLocaleString('en-US', { month: 'short' }),
      holidays: monthHolidays,
    };
  });

  const yearlyData = [2024, 2025, 2026, 2027].map((year) => {
    const yearHolidays = employee.holidays.filter((h) => h.year === year).length;
    return {
      year: year.toString(),
      holidays: yearHolidays,
    };
  });

  const handleAddHoliday = async () => {
    if (!newHoliday) {
      alert('Please select a date');
      return;
    }
    const count = Math.max(1, parseInt(newHolidayDayCount, 10) || 1);
    const days = consecutiveHolidaysFrom(newHoliday, count, {
      excludeFromDeduction: newLeaveHolidayNoDeduction,
      leaveType: isEnhancedMode ? newHolidayLeaveType : 'full',
    });
    if (days.length === 0) {
      alert('Invalid start date');
      return;
    }

    try {
      for (const h of days) {
        await addHoliday(employee.id, h);
      }
      setNewHoliday('');
      setNewHolidayDayCount('1');
      setNewHolidayLeaveType('full');
      setNewLeaveHolidayNoDeduction(false);
      setShowAddHoliday(false);
    } catch {
      /* error shown in layout */
    }
  };

  const handleRemoveHoliday = async (date: string) => {
    if (!confirm('Are you sure you want to remove this holiday?')) {
      return;
    }
    try {
      await removeHoliday(employee.id, date);
    } catch {
      /* error shown in layout */
    }
  };

  const yearNow = new Date().getFullYear();
  const holidayYearOptions = Array.from({ length: 14 }, (_, i) => yearNow + 1 - i);

  const holidaysForView = employee.holidays
    .filter((h) => h.month === holidayMonth && h.year === holidayYear)
    .sort((a, b) => b.date.localeCompare(a.date));

  const handleStartEditLeave = (isoDate: string) => {
    setEditingLeaveDate(isoDate);
    setEditLeaveDateInput(isoDate);
  };

  const handleSaveLeaveEdit = async () => {
    if (!editingLeaveDate || !editLeaveDateInput) return;
    const next = holidayFromDateInput(editLeaveDateInput);
    if (
      next.date !== editingLeaveDate &&
      employee.holidays.some((h) => h.date === next.date)
    ) {
      alert('That date already has a leave recorded.');
      return;
    }
    try {
      if (editLeaveDateInput !== editingLeaveDate) {
        const prev = employee.holidays.find((h) => h.date === editingLeaveDate);
        await removeHoliday(employee.id, editingLeaveDate);
        await addHoliday(employee.id, {
          ...next,
          ...(prev?.leaveType === 'half' ? { leaveType: 'half' as const } : {}),
          ...(prev?.excludeFromDeduction ? { excludeFromDeduction: true } : {}),
        });
      }
      setEditingLeaveDate(null);
      setEditLeaveDateInput('');
    } catch {
      /* error shown in layout */
    }
  };

  const handleCancelLeaveEdit = () => {
    setEditingLeaveDate(null);
    setEditLeaveDateInput('');
  };

  const displayAadhar =
    isEditing && removeAadhar
      ? undefined
      : isEditing && editAadharPhoto !== undefined
        ? editAadharPhoto
        : employee.aadharPhoto;

  return (
    <div>
      <button
        onClick={() => navigate('/')}
        className="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6"
      >
        <ArrowLeft className="w-5 h-5" />
        Back to Dashboard
      </button>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        <div className="lg:col-span-2 bg-white rounded-lg shadow-sm border border-gray-200 p-6">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
            {!isEditing ? (
              <>
                <div>
                  <h2 className="text-2xl text-gray-900 mb-2">{employee.name}</h2>
                  <div className="flex flex-wrap items-center gap-4 text-gray-600">
                    <div className="flex items-center gap-2">
                      <Phone className="w-4 h-4 shrink-0" />
                      {employee.phone?.trim() ? (
                        <span>{employee.phone}</span>
                      ) : (
                        <span className="text-gray-400">No phone on file</span>
                      )}
                    </div>
                    {employee.dateOfJoining && (
                      <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4" />
                        <span>Joined: {new Date(employee.dateOfJoining).toLocaleDateString()}</span>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={startEditing}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
                  >
                    <Pencil className="w-4 h-4" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteEmployee}
                    className="inline-flex items-center gap-2 px-4 py-2 border border-red-300 text-red-700 text-sm rounded-lg hover:bg-red-50"
                  >
                    <UserX className="w-4 h-4" />
                    Delete
                  </button>
                </div>
              </>
            ) : (
              <form onSubmit={handleSaveEmployee} className="w-full space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <h2 className="text-lg font-semibold text-gray-900">Edit employee</h2>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={cancelEditing}
                      className="px-4 py-2 bg-gray-200 text-gray-800 text-sm rounded-lg hover:bg-gray-300"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
                    >
                      Save changes
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-sm text-gray-700 mb-1">Name</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm text-gray-700 mb-1">Phone (optional)</label>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Leave blank if not available"
                  />
                </div>
                <div>
                  <label className="block text-sm text-gray-700 mb-1">Monthly salary (₹)</label>
                  <input
                    type="number"
                    value={editSalary}
                    onChange={(e) => setEditSalary(e.target.value)}
                    min={0}
                    step="0.01"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm text-gray-700 mb-1">Date of joining</label>
                  <input
                    type="date"
                    value={editDateOfJoining}
                    onChange={(e) => setEditDateOfJoining(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-sm text-gray-700 mb-1">Aadhar card photo (optional)</label>
                  <p className="text-xs text-gray-500 mb-2">Stored in MongoDB as image data with this employee record.</p>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleEditImage}
                    className="hidden"
                    id="edit-aadhar-upload"
                  />
                  <label
                    htmlFor="edit-aadhar-upload"
                    className="inline-flex items-center gap-2 px-3 py-2 border border-dashed border-gray-300 rounded-lg cursor-pointer hover:border-blue-500 text-sm text-gray-600"
                  >
                    <Upload className="w-4 h-4" />
                    Replace photo
                  </label>
                  {(employee.aadharPhoto || editAadharPhoto) && (
                    <button
                      type="button"
                      onClick={() => {
                        setRemoveAadhar(true);
                        setEditAadharPhoto(undefined);
                      }}
                      className="ml-3 text-sm text-red-600 hover:underline"
                    >
                      Remove photo
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>

          {displayAadhar && (
            <div className="mb-6">
              <div className="flex items-center gap-2 mb-3">
                <CreditCard className="w-5 h-5 text-gray-400" />
                <h3 className="text-sm text-gray-700">Aadhar Card</h3>
              </div>
              <img
                src={displayAadhar}
                alt="Aadhar card"
                className="rounded-lg border border-gray-300 max-w-md"
              />
            </div>
          )}

          {!isEditing && (
            <div className="grid grid-cols-2 gap-4 p-4 bg-gray-50 rounded-lg">
              <div className="col-span-2 pb-2 border-b border-gray-200 mb-1">
                <p className="text-xs text-gray-500">
                  Payroll view: {payrollMonthLabel} {viewYear} (matches dashboard month)
                </p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Base Salary</p>
                <p className="text-xl text-gray-900">₹{formatInr(currentMonthSalary.baseSalary)}</p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Final Salary</p>
                <p className="text-xl text-green-600">₹{formatInr(currentMonthSalary.finalSalary)}</p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Absent Days</p>
                <p className="text-xl text-red-600">{formatDayValue(currentMonthSalary.absentDays)}</p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Days On Time</p>
                <p className="text-xs text-gray-500 mb-2">
                  {attendanceSummary
                    ? `From fingerprint (punch-in by ${formatTime12(LATE_AFTER)}): `
                    : 'From leaves (30 − leave days): '}
                  {formatDayValue(computedDaysOnTime)}
                  {hasDaysOverride ? ' · saved override' : ''}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={0.5}
                    value={daysOnTimeDraft}
                    onChange={(e) => setDaysOnTimeDraft(e.target.value)}
                    className="w-24 px-2 py-1.5 border border-gray-300 rounded-lg text-xl text-green-600 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveDaysOnTime()}
                    className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Save
                  </button>
                  {hasDaysOverride && (
                    <button
                      type="button"
                      onClick={() => void handleResetDaysOnTime()}
                      className="px-3 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50"
                    >
                      Reset to calculated
                    </button>
                  )}
                </div>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Daily Rate</p>
                <p className="text-lg text-gray-900">₹{formatInr(currentMonthSalary.dailyRate)}</p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Deduction</p>
                <p className="text-lg text-red-600">-₹{formatInr(currentMonthSalary.deduction)}</p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="text-sm text-gray-600 mb-1">Advance paid</p>
                <p className="text-xs text-gray-500 mb-2">Subtracted from this month&apos;s final salary</p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={advanceDraft}
                    onChange={(e) => setAdvanceDraft(e.target.value)}
                    className="w-28 px-2 py-1.5 border border-gray-300 rounded-lg text-lg text-orange-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveAdvance()}
                    className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    Save
                  </button>
                  {hasAdvance && (
                    <button
                      type="button"
                      onClick={() => void handleResetAdvance()}
                      className="px-3 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
              {isEnhancedMode && (
                <div>
                  <p className="text-sm text-gray-600 mb-1">Extra Pay</p>
                  <p className="text-lg text-blue-700">₹{formatInr(currentMonthSalary.extraPay)}</p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-lg text-gray-900">Leaves / absences</h3>
            <button
              type="button"
              onClick={() => {
                if (!showAddHoliday) {
                  setNewHoliday(firstDayOfMonthIso(viewYear, viewMonth));
                  setNewHolidayDayCount('1');
                  setNewHolidayLeaveType('full');
                  setNewLeaveHolidayNoDeduction(false);
                }
                setShowAddHoliday(!showAddHoliday);
              }}
              className="p-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100"
              title="Add leave"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>
          <p className="text-xs text-gray-500 mb-4">
            Choose any month to view or edit past leaves. Add leave uses the calendar date (any month/year).
          </p>

          <div className="flex flex-wrap gap-2 mb-4">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Month</label>
              <select
                value={holidayMonth}
                onChange={(e) => {
                  const m = Number(e.target.value);
                  setHolidayMonth(m);
                  setViewMonthYear(m, holidayYear);
                  setEditingLeaveDate(null);
                  setEditLeaveDateInput('');
                }}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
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
                value={holidayYear}
                onChange={(e) => {
                  const y = Number(e.target.value);
                  setHolidayYear(y);
                  setViewMonthYear(holidayMonth, y);
                  setEditingLeaveDate(null);
                  setEditLeaveDateInput('');
                }}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {holidayYearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {showAddHoliday && (
            <div className="mb-4 p-3 bg-gray-50 rounded-lg space-y-2">
              <p className="text-xs text-gray-600">
                Start date and number of days add consecutive entries. Use &quot;Leave holiday&quot; for paid /
                non-deducting leave.
              </p>
              {isEnhancedMode && (
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Leave type</label>
                  <select
                    value={newHolidayLeaveType}
                    onChange={(e) => setNewHolidayLeaveType(e.target.value as LeaveType)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="full">Full day</option>
                    <option value="half">Half day</option>
                  </select>
                </div>
              )}
              <input
                type="date"
                value={newHoliday}
                onChange={(e) => setNewHoliday(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div>
                <label className="block text-xs text-gray-500 mb-1">Number of days</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={newHolidayDayCount}
                  onChange={(e) => setNewHolidayDayCount(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newLeaveHolidayNoDeduction}
                  onChange={(e) => setNewLeaveHolidayNoDeduction(e.target.checked)}
                  className="rounded border-gray-300"
                />
                Leave holiday (no salary deduction)
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleAddHoliday}
                  className="flex-1 px-3 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
                >
                  Add leave
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddHoliday(false);
                    setNewHoliday('');
                    setNewHolidayDayCount('1');
                    setNewHolidayLeaveType('full');
                    setNewLeaveHolidayNoDeduction(false);
                  }}
                  className="flex-1 px-3 py-2 bg-gray-200 text-gray-700 text-sm rounded-lg hover:bg-gray-300"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2 max-h-96 overflow-y-auto">
            {holidaysForView.map((holiday) => (
              <div key={holiday.date} className="p-3 bg-gray-50 rounded-lg space-y-2">
                {editingLeaveDate === holiday.date ? (
                  <>
                    <input
                      type="date"
                      value={editLeaveDateInput}
                      onChange={(e) => setEditLeaveDateInput(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveLeaveEdit()}
                        className="flex-1 px-2 py-1.5 bg-blue-600 text-white text-xs rounded-lg hover:bg-blue-700"
                      >
                        Save date
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelLeaveEdit}
                        className="flex-1 px-2 py-1.5 bg-gray-200 text-gray-800 text-xs rounded-lg"
                      >
                        Cancel
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-sm text-gray-900">{formatHolidayLabel(holiday.date)}</span>
                      {isEnhancedMode && (
                        <p className="text-xs text-gray-500">
                          {holiday.leaveType === 'half' ? 'Half day leave' : 'Full day leave'}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStartEditLeave(holiday.date)}
                        className="p-1.5 text-blue-600 hover:bg-blue-50 rounded"
                        title="Change date"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveHoliday(holiday.date)}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded"
                        title="Remove"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!holiday.excludeFromDeduction}
                      onChange={(e) => {
                        patchHoliday(employee.id, holiday.date, {
                          excludeFromDeduction: e.target.checked,
                        }).catch(() => {
                          /* error shown in layout */
                        });
                      }}
                      className="rounded border-gray-300"
                    />
                    Leave holiday (no salary deduction)
                  </label>
                  {isEnhancedMode && (
                    <div>
                      <label className="block text-[11px] text-gray-500 mb-1">Leave type</label>
                      <select
                        value={holiday.leaveType ?? 'full'}
                        onChange={(e) => {
                          patchHoliday(employee.id, holiday.date, {
                            leaveType: e.target.value as LeaveType,
                          }).catch(() => {
                            /* error shown in layout */
                          });
                        }}
                        className="w-full px-2 py-1.5 border border-gray-300 rounded text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="full">Full day</option>
                        <option value="half">Half day</option>
                      </select>
                    </div>
                  )}
                  </div>
                )}
              </div>
            ))}

            {holidaysForView.length === 0 && (
              <p className="text-sm text-gray-500 text-center py-4">
                No leaves recorded for {MONTH_OPTIONS.find((m) => m.value === holidayMonth)?.label}{' '}
                {holidayYear}
              </p>
            )}
          </div>
        </div>
      </div>

      {monthAttendance && attendanceSummary && (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 mb-6">
          <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
            <div>
              <h3 className="text-lg text-gray-900 flex items-center gap-2">
                Fingerprint attendance · {payrollMonthLabel} {viewYear}
                {attendanceSummary.delayedSalary && (
                  <span className="text-xs font-semibold uppercase bg-red-100 text-red-700 px-2 py-0.5 rounded">
                    Delayed salary
                  </span>
                )}
              </h3>
              <p className="text-xs text-gray-500">
                Late = punch-in after {formatTime12(LATE_AFTER)} · {DELAYED_SALARY_MIN_LATE_DAYS}+ late days = delayed
                salary
                {monthAttendance.importedAt &&
                  ` · imported ${new Date(monthAttendance.importedAt).toLocaleString()}`}
                {monthAttendance.fileName && ` from ${monthAttendance.fileName}`}
                {employee.biometricCode && ` · machine code ${employee.biometricCode}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleClearAttendance()}
              className="px-3 py-1.5 text-sm border border-red-300 text-red-700 rounded-lg hover:bg-red-50"
            >
              Remove this month&apos;s data
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 mb-4 text-center">
            {[
              { label: 'Present', value: attendanceSummary.present, cls: 'text-gray-900' },
              { label: 'Week off', value: attendanceSummary.weekOff, cls: 'text-gray-600' },
              { label: 'Absent', value: attendanceSummary.absent, cls: 'text-red-600' },
              { label: 'On time', value: attendanceSummary.onTime, cls: 'text-green-600' },
              { label: 'Late', value: attendanceSummary.late, cls: 'text-orange-600' },
              { label: 'No punch-in', value: attendanceSummary.missingIn, cls: 'text-gray-500' },
              { label: 'Avg in', value: formatTime12(attendanceSummary.avgIn), cls: 'text-gray-900' },
              { label: 'Avg out', value: formatTime12(attendanceSummary.avgOut), cls: 'text-gray-900' },
            ].map((s) => (
              <div key={s.label} className="rounded-lg bg-gray-50 p-2">
                <p className="text-xs text-gray-500">{s.label}</p>
                <p className={`text-lg ${s.cls}`}>{s.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-4 sm:grid-cols-7 lg:grid-cols-10 gap-2">
            {Array.from({ length: daysInMonth(viewYear, viewMonth) }, (_, i) => i + 1).map((day) => {
              const d = monthAttendance.days.find((x) => x.day === day);
              let cls = 'border-gray-200 bg-white text-gray-400';
              let body: string = '—';
              if (d?.status === 'absent') {
                cls = 'border-red-200 bg-red-50 text-red-700';
                body = 'Absent';
              } else if (d?.status === 'weekoff') {
                cls = 'border-gray-200 bg-gray-100 text-gray-600';
                body = 'Week off';
              } else if (d?.status === 'present') {
                const late = isLate(d.in);
                cls = late
                  ? 'border-orange-300 bg-orange-50 text-orange-800'
                  : d.in
                    ? 'border-green-200 bg-green-50 text-green-800'
                    : 'border-yellow-200 bg-yellow-50 text-yellow-800';
                body = `${d.in ? formatTime12(d.in) : 'no in'} – ${d.out ? formatTime12(d.out) : 'no out'}`;
              }
              return (
                <div key={day} className={`rounded border px-1.5 py-1 text-[11px] leading-tight ${cls}`}>
                  <p className="font-semibold">{day}</p>
                  <p>{body}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {isEnhancedMode && (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 mb-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h3 className="text-lg text-gray-900">Extra work</h3>
              <p className="text-sm text-gray-600">
                Save extra full days and half days for {payrollMonthLabel} {viewYear}. Extra pay follows the daily rate.
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-gray-500">Current extra pay</p>
              <p className="text-lg text-blue-700">₹{formatInr(currentMonthSalary.extraPay)}</p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-gray-700 mb-1">Extra full days</label>
              <input
                type="number"
                min={0}
                step={0.5}
                value={extraFullDaysDraft}
                onChange={(e) => setExtraFullDaysDraft(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm text-gray-700 mb-1">Extra half days</label>
              <input
                type="number"
                min={0}
                step={0.5}
                value={extraHalfDaysDraft}
                onChange={(e) => setExtraHalfDaysDraft(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
          <div className="flex gap-2 mt-4">
            <button
              type="button"
              onClick={() => void handleSaveExtraWork()}
              className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
            >
              Save extra work
            </button>
            {employee.monthlyExtraWork?.some((e) => e.month === viewMonth && e.year === viewYear) && (
              <button
                type="button"
                onClick={() => void handleResetExtraWork()}
                className="px-4 py-2 border border-gray-300 text-gray-700 text-sm rounded-lg hover:bg-gray-50"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
          <h3 className="text-lg text-gray-900 mb-4">Monthly Holiday Analysis ({viewYear})</h3>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={monthlyAnalysis}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="month" />
              <YAxis />
              <Tooltip />
              <Bar dataKey="holidays" fill="#ef4444" name="Holidays" />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
          <h3 className="text-lg text-gray-900 mb-4">Yearly Holiday Graph</h3>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={yearlyData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="year" />
              <YAxis />
              <Tooltip />
              <Legend />
              <Bar dataKey="holidays" fill="#3b82f6" name="Total Holidays" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};
