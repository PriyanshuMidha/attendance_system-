import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { apiFetch } from '../../lib/api';
import {
  summarizeAttendance,
  type AttendanceDay,
  type AttendanceSummary,
  type MonthAttendance,
} from '../../lib/biometric';
import { useAuth } from './AuthContext';

export type { AttendanceDay, AttendanceSummary, MonthAttendance };

export type AttendanceImportRow = {
  employeeId: string;
  biometricCode?: string;
  days: AttendanceDay[];
};

export type LeaveType = 'full' | 'half';

export interface Holiday {
  date: string;
  month: number;
  year: number;
  leaveType?: LeaveType;
  /** Paid / calendar leave: recorded but not counted toward salary deduction */
  excludeFromDeduction?: boolean;
  /** 'biometric' when created automatically from a fingerprint import */
  source?: 'biometric';
}

/** Parse `<input type="date">` value (YYYY-MM-DD) so month/year are not shifted by UTC. */
export function holidayFromDateInput(
  isoDate: string,
  opts?: { excludeFromDeduction?: boolean; leaveType?: LeaveType }
): Holiday {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate);
  let base: Holiday;
  if (m) {
    base = { date: isoDate, month: Number(m[2]), year: Number(m[1]) };
  } else {
    const d = new Date(isoDate);
    base = {
      date: isoDate,
      month: d.getMonth() + 1,
      year: d.getFullYear(),
    };
  }
  if (opts?.excludeFromDeduction) {
    base = { ...base, excludeFromDeduction: true };
  }
  if (opts?.leaveType === 'half') {
    base = { ...base, leaveType: 'half' };
  }
  return base;
}

/** Consecutive calendar days starting at `isoDate` (YYYY-MM-DD), local calendar semantics. */
export function consecutiveHolidaysFrom(
  isoDate: string,
  count: number,
  opts?: { excludeFromDeduction?: boolean; leaveType?: LeaveType }
): Holiday[] {
  const n = Math.min(365, Math.max(1, Math.floor(Number(count)) || 1));
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((x) => Number.isNaN(x))) return [];
  const [ys, ms, ds] = parts;
  const cur = new Date(ys, ms - 1, ds);
  if (Number.isNaN(cur.getTime())) return [];
  const out: Holiday[] = [];
  for (let i = 0; i < n; i++) {
    const y = cur.getFullYear();
    const mo = cur.getMonth() + 1;
    const d = cur.getDate();
    const date = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    out.push(holidayFromDateInput(date, opts));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

export type MonthDaysOnTimeEntry = { month: number; year: number; daysOnTime: number };
export type MonthExtraWorkEntry = {
  month: number;
  year: number;
  extraFullDays: number;
  extraHalfDays: number;
};
export type MonthAdvanceEntry = { month: number; year: number; amount: number };

export interface Employee {
  id: string;
  accountMode?: 'legacy' | 'enhanced';
  name: string;
  /** Empty string or omitted when not provided */
  phone?: string;
  salary: number;
  aadharPhoto?: string;
  dateOfJoining?: string;
  holidays: Holiday[];
  /** Per-month display override; does not affect deduction / final salary */
  monthlyDaysOnTime?: MonthDaysOnTimeEntry[];
  monthlyExtraWork?: MonthExtraWorkEntry[];
  monthlyAdvances?: MonthAdvanceEntry[];
  /** Daily punches imported from the fingerprint machine */
  monthlyAttendance?: MonthAttendance[];
  /** Employee code on the fingerprint machine */
  biometricCode?: string;
}

/** PATCH body: use `aadharPhoto: null` to clear the image in MongoDB. */
export type EmployeeUpdate = Partial<Omit<Employee, 'aadharPhoto'>> & { aadharPhoto?: string | null };

interface EmployeeContextType {
  employees: Employee[];
  loading: boolean;
  error: string | null;
  refreshEmployees: () => Promise<void>;
  addEmployee: (employee: Omit<Employee, 'id' | 'holidays'> & { holidays?: Holiday[] }) => Promise<Employee>;
  updateEmployee: (id: string, employee: EmployeeUpdate) => Promise<void>;
  deleteEmployee: (id: string) => Promise<void>;
  addHoliday: (id: string, holiday: Holiday) => Promise<void>;
  removeHoliday: (id: string, date: string) => Promise<void>;
  patchHoliday: (
    id: string,
    date: string,
    patch: { excludeFromDeduction?: boolean; leaveType?: LeaveType }
  ) => Promise<void>;
  patchMonthDaysOnTime: (
    id: string,
    month: number,
    year: number,
    payload: { daysOnTime: number } | { clear: true }
  ) => Promise<void>;
  patchMonthExtraWork: (
    id: string,
    month: number,
    year: number,
    payload:
      | { extraFullDays: number; extraHalfDays: number }
      | { clear: true }
  ) => Promise<void>;
  patchMonthAdvance: (
    id: string,
    month: number,
    year: number,
    payload: { amount: number } | { clear: true }
  ) => Promise<void>;
  importAttendance: (payload: {
    month: number;
    year: number;
    fileName?: string;
    addAbsentAsLeave: boolean;
    rows: AttendanceImportRow[];
  }) => Promise<{ updatedCount: number; errors: { employeeId: string; error: string }[] }>;
  clearMonthAttendance: (id: string, month: number, year: number) => Promise<void>;
  getEmployee: (id: string) => Employee | undefined;
  calculateSalary: (employee: Employee, month?: number, year?: number) => {
    baseSalary: number;
    absentDays: number;
    /** From fingerprint data when imported for the month (punch-in ≤ 10:45), else 30 − leave days */
    daysOnTime: number;
    /** null when no fingerprint data for the month */
    lateDays: number | null;
    delayedSalary: boolean;
    attendance: AttendanceSummary | null;
    dailyRate: number;
    deduction: number;
    extraPay: number;
    advanceDeduction: number;
    finalSalary: number;
  };
}

const EmployeeContext = createContext<EmployeeContextType | undefined>(undefined);

export const useEmployees = () => {
  const context = useContext(EmployeeContext);
  if (!context) {
    throw new Error('useEmployees must be used within EmployeeProvider');
  }
  return context;
};

export const EmployeeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { authMode } = useAuth();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const authHeaders = useCallback(
    () => ({
      'x-auth-mode': authMode ?? 'legacy',
    }),
    [authMode]
  );

  const refreshEmployees = useCallback(async () => {
    setError(null);
    try {
      const list = await apiFetch<Employee[]>('/employees', {
        headers: authHeaders(),
      });
      setEmployees(Array.isArray(list) ? list : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load employees');
      setEmployees([]);
    }
  }, [authHeaders]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await refreshEmployees();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshEmployees]);

  const addEmployee = async (
    employee: Omit<Employee, 'id' | 'holidays'> & { holidays?: Holiday[] }
  ) => {
    setError(null);
    try {
      const holidaysPayload = (employee.holidays || []).map((h) => ({
        date: h.date,
        month: h.month,
        year: h.year,
        ...(h.leaveType === 'half' ? { leaveType: 'half' } : {}),
        ...(h.excludeFromDeduction ? { excludeFromDeduction: true } : {}),
      }));
      const created = await apiFetch<Employee>('/employees', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          name: employee.name,
          phone: employee.phone?.trim() ?? '',
          salary: employee.salary,
          aadharPhoto: employee.aadharPhoto,
          dateOfJoining: employee.dateOfJoining,
          holidays: holidaysPayload,
        }),
      });
      setEmployees((prev) => [...prev, created]);
      return created;
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to add employee';
      setError(msg);
      throw e;
    }
  };

  const updateEmployee = async (id: string, updates: EmployeeUpdate) => {
    setError(null);
    try {
      const payload: Record<string, unknown> = {};
      if (updates.name !== undefined) payload.name = updates.name;
      if (updates.phone !== undefined) payload.phone = updates.phone;
      if (updates.salary !== undefined) payload.salary = updates.salary;
      if (updates.dateOfJoining !== undefined) payload.dateOfJoining = updates.dateOfJoining;
      if (updates.aadharPhoto === null) payload.aadharPhoto = null;
      else if (updates.aadharPhoto !== undefined) payload.aadharPhoto = updates.aadharPhoto;

      const updated = await apiFetch<Employee>(`/employees/${id}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
      setEmployees((prev) => prev.map((emp) => (emp.id === id ? updated : emp)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to update employee';
      setError(msg);
      throw e;
    }
  };

  const deleteEmployee = async (id: string) => {
    setError(null);
    try {
      await apiFetch(`/employees/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      setEmployees((prev) => prev.filter((emp) => emp.id !== id));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to delete employee';
      setError(msg);
      throw e;
    }
  };

  const addHoliday = async (id: string, holiday: Holiday) => {
    setError(null);
    try {
      const body: Record<string, unknown> = {
        date: holiday.date,
        month: holiday.month,
        year: holiday.year,
      };
      if (holiday.leaveType === 'half') body.leaveType = 'half';
      if (holiday.excludeFromDeduction) body.excludeFromDeduction = true;
      const updated = await apiFetch<Employee>(`/employees/${id}/holidays`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(body),
      });
      setEmployees((prev) => prev.map((emp) => (emp.id === id ? updated : emp)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to add holiday';
      setError(msg);
      throw e;
    }
  };

  const patchHoliday = async (
    id: string,
    date: string,
    patch: { excludeFromDeduction?: boolean; leaveType?: LeaveType }
  ) => {
    setError(null);
    try {
      const enc = encodeURIComponent(date);
      const updated = await apiFetch<Employee>(`/employees/${id}/holidays/${enc}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify(patch),
      });
      setEmployees((prev) => prev.map((emp) => (emp.id === id ? updated : emp)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to update leave';
      setError(msg);
      throw e;
    }
  };

  const patchMonthExtraWork = async (
    id: string,
    month: number,
    year: number,
    payload:
      | { extraFullDays: number; extraHalfDays: number }
      | { clear: true }
  ) => {
    setError(null);
    try {
      let body: Record<string, unknown>;
      if ('clear' in payload && payload.clear) {
        body = { month, year, clear: true };
      } else {
        const p = payload as { extraFullDays: number; extraHalfDays: number };
        body = {
          month,
          year,
          extraFullDays: p.extraFullDays,
          extraHalfDays: p.extraHalfDays,
        };
      }
      const updated = await apiFetch<Employee>(`/employees/${id}/month-extra-work`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify(body),
      });
      setEmployees((prev) => prev.map((emp) => (emp.id === id ? updated : emp)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to update extra work';
      setError(msg);
      throw e;
    }
  };

  const patchMonthAdvance = async (
    id: string,
    month: number,
    year: number,
    payload: { amount: number } | { clear: true }
  ) => {
    setError(null);
    try {
      let body: Record<string, unknown>;
      if ('clear' in payload && payload.clear) {
        body = { month, year, clear: true };
      } else {
        body = { month, year, amount: (payload as { amount: number }).amount };
      }
      const updated = await apiFetch<Employee>(`/employees/${id}/month-advance`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify(body),
      });
      setEmployees((prev) => prev.map((emp) => (emp.id === id ? updated : emp)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to update advance';
      setError(msg);
      throw e;
    }
  };

  const removeHoliday = async (id: string, date: string) => {
    setError(null);
    try {
      const enc = encodeURIComponent(date);
      const updated = await apiFetch<Employee>(`/employees/${id}/holidays/${enc}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      setEmployees((prev) => prev.map((emp) => (emp.id === id ? updated : emp)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to remove holiday';
      setError(msg);
      throw e;
    }
  };

  const patchMonthDaysOnTime = async (
    id: string,
    month: number,
    year: number,
    payload: { daysOnTime: number } | { clear: true }
  ) => {
    setError(null);
    try {
      const body =
        'clear' in payload && payload.clear
          ? { month, year, clear: true }
          : { month, year, daysOnTime: (payload as { daysOnTime: number }).daysOnTime };
      const updated = await apiFetch<Employee>(`/employees/${id}/month-days-on-time`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify(body),
      });
      setEmployees((prev) => prev.map((emp) => (emp.id === id ? updated : emp)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to update days on time';
      setError(msg);
      throw e;
    }
  };

  const importAttendance: EmployeeContextType['importAttendance'] = async (payload) => {
    setError(null);
    try {
      const res = await apiFetch<{
        updated: Employee[];
        errors: { employeeId: string; error: string }[];
      }>('/attendance/import', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
      const byId = new Map(res.updated.map((e) => [e.id, e]));
      // Import may also release a machine code from another employee → reload everyone.
      setEmployees((prev) => prev.map((emp) => byId.get(emp.id) ?? emp));
      await refreshEmployees();
      return { updatedCount: res.updated.length, errors: res.errors ?? [] };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to import attendance';
      setError(msg);
      throw e;
    }
  };

  const clearMonthAttendance = async (id: string, month: number, year: number) => {
    setError(null);
    try {
      const updated = await apiFetch<Employee>(`/employees/${id}/attendance/${year}/${month}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      setEmployees((prev) => prev.map((emp) => (emp.id === id ? updated : emp)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to remove attendance';
      setError(msg);
      throw e;
    }
  };

  const getEmployee = (id: string) => employees.find((emp) => emp.id === id);

  const calculateSalary = (employee: Employee, month?: number, year?: number) => {
    const currentDate = new Date();
    const targetMonth = month ?? currentDate.getMonth() + 1;
    const targetYear = year ?? currentDate.getFullYear();

    const monthLeaves = employee.holidays.filter(
      (h) => h.month === targetMonth && h.year === targetYear
    );
    const totalLeaveDays = monthLeaves.length;
    const deductibleLeaveDays = monthLeaves.filter((h) => !h.excludeFromDeduction).length;

    const dailyRate = employee.salary / 30;

    let deduction = 0;
    let absentDays = totalLeaveDays;
    let computedDaysOnTime = 30 - totalLeaveDays;
    let extraPay = 0;
    const advanceEntry = employee.monthlyAdvances?.find(
      (e) => e.month === targetMonth && e.year === targetYear
    );
    const advanceDeduction = Math.max(0, Number(advanceEntry?.amount ?? 0));

    if (authMode === 'enhanced') {
      absentDays = monthLeaves.reduce((sum, h) => sum + (h.leaveType === 'half' ? 0.5 : 1), 0);
      computedDaysOnTime = 30 - absentDays;
      deduction = monthLeaves.reduce((sum, h) => {
        if (h.excludeFromDeduction) return sum;
        return sum + (h.leaveType === 'half' ? dailyRate * 0.5 : dailyRate);
      }, 0);
      const extraEntry = employee.monthlyExtraWork?.find(
        (e) => e.month === targetMonth && e.year === targetYear
      );
      extraPay =
        ((extraEntry?.extraFullDays ?? 0) * dailyRate) +
        ((extraEntry?.extraHalfDays ?? 0) * dailyRate * 0.5);
    } else if (deductibleLeaveDays > 0) {
      const firstTwoDays = Math.min(deductibleLeaveDays, 2);
      const remainingDays = Math.max(0, deductibleLeaveDays - 2);

      deduction = firstTwoDays * dailyRate * 0.5 + remainingDays * dailyRate;
    }
    const monthAttendance = employee.monthlyAttendance?.find(
      (e) => e.month === targetMonth && e.year === targetYear
    );
    const attendance = monthAttendance
      ? summarizeAttendance(monthAttendance.days, targetMonth, targetYear)
      : null;
    // Days On Time keeps its original meaning (30 − leave days). Fingerprint absences reach it
    // through the leaves the import creates; late days are reported separately.

    const dotOverride = employee.monthlyDaysOnTime?.find(
      (e) => e.month === targetMonth && e.year === targetYear
    );
    const daysOnTime =
      dotOverride != null && Number.isFinite(dotOverride.daysOnTime)
        ? Math.min(30, Math.max(0, dotOverride.daysOnTime))
        : computedDaysOnTime;
    const finalSalary = employee.salary - deduction + extraPay - advanceDeduction;

    return {
      baseSalary: employee.salary,
      absentDays: parseFloat(absentDays.toFixed(2)),
      daysOnTime: parseFloat(daysOnTime.toFixed(2)),
      lateDays: attendance ? attendance.late : null,
      delayedSalary: attendance?.delayedSalary ?? false,
      attendance,
      dailyRate: parseFloat(dailyRate.toFixed(2)),
      deduction: parseFloat(deduction.toFixed(2)),
      extraPay: parseFloat(extraPay.toFixed(2)),
      advanceDeduction: parseFloat(advanceDeduction.toFixed(2)),
      finalSalary: parseFloat(finalSalary.toFixed(2)),
    };
  };

  return (
    <EmployeeContext.Provider
      value={{
        employees,
        loading,
        error,
        refreshEmployees,
        addEmployee,
        updateEmployee,
        deleteEmployee,
        addHoliday,
        removeHoliday,
        patchHoliday,
        patchMonthDaysOnTime,
        patchMonthExtraWork,
        patchMonthAdvance,
        getEmployee,
        calculateSalary,
        importAttendance,
        clearMonthAttendance,
      }}
    >
      {children}
    </EmployeeContext.Provider>
  );
};
