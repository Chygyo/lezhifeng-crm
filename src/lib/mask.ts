import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { Customer, CustomerPool, ReclaimInfo } from './types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const clean = phone.trim();
  if (!clean) return null;
  const len = clean.length;
  if (len === 11) {
    return `${clean.slice(0, 3)}****${clean.slice(7, 11)}`;
  }
  if (len >= 7) {
    return `${clean.slice(0, 3)}****${clean.slice(len - 2)}`;
  }
  if (len >= 3) {
    return `${clean.slice(0, 1)}***${clean.slice(len - 1)}`;
  }
  return '***';
}

export function normalizeCreditCode(code: string | null | undefined): string | null {
  if (!code) return null;
  const clean = code.trim().toUpperCase().replace(/\s+/g, '');
  return clean.length > 0 ? clean : null;
}

export function normalizeCompanyName(name: string): string {
  return name
    .trim()
    .replace(/[\s()（）·\-_.]+/g, '')
    .toLowerCase();
}

export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const clean = phone.trim().replace(/[\s\-()（）+]/g, '');
  return clean.length > 0 ? clean : null;
}

export function getShanghaiDayStartIso(now: Date = new Date()): string {
  // Asia/Shanghai is fixed UTC+8 with no DST
  const offsetMs = 8 * 60 * 60 * 1000;
  const shanghaiMs = now.getTime() + offsetMs;
  const shanghaiDate = new Date(shanghaiMs);
  shanghaiDate.setUTCHours(0, 0, 0, 0);
  return new Date(shanghaiDate.getTime() - offsetMs).toISOString();
}

export function computeReclaimInfo(
  customer: Pick<
    Customer,
    'pool_status' | 'reclaim_exempt' | 'claimed_at' | 'first_follow_at' | 'last_follow_at' | 'reclaim_warned_at'
  >,
  pool: Pick<CustomerPool, 'first_follow_days' | 'inactive_reclaim_days' | 'warn_before_days'>,
  now: Date = new Date(),
): ReclaimInfo {
  if (customer.pool_status === 'protected' || customer.reclaim_exempt) {
    return {
      deadline_at: null,
      days_left: null,
      reason_type: 'exempt',
      is_warning: false,
      is_overdue: false,
    };
  }
  if (customer.pool_status !== 'claimed') {
    return {
      deadline_at: null,
      days_left: null,
      reason_type: null,
      is_warning: false,
      is_overdue: false,
    };
  }

  const dayMs = 24 * 60 * 60 * 1000;
  let baseIso: string | null = null;
  let limitDays = 0;
  let reasonType: 'first_follow' | 'inactive' | null = null;

  if (!customer.first_follow_at && pool.first_follow_days > 0) {
    baseIso = customer.claimed_at;
    limitDays = pool.first_follow_days;
    reasonType = 'first_follow';
  } else if (customer.first_follow_at && pool.inactive_reclaim_days > 0) {
    baseIso = customer.last_follow_at || customer.claimed_at;
    limitDays = pool.inactive_reclaim_days;
    reasonType = 'inactive';
  }

  if (!baseIso || limitDays <= 0 || !reasonType) {
    return {
      deadline_at: null,
      days_left: null,
      reason_type: null,
      is_warning: false,
      is_overdue: false,
    };
  }

  const deadlineMs = new Date(baseIso).getTime() + limitDays * dayMs;
  const remainingMs = deadlineMs - now.getTime();
  const daysLeft = Math.ceil(remainingMs / dayMs);
  const isOverdue = remainingMs <= 0;
  const isWarning =
    Boolean(customer.reclaim_warned_at) ||
    (pool.warn_before_days > 0 && remainingMs <= pool.warn_before_days * dayMs);

  return {
    deadline_at: new Date(deadlineMs).toISOString(),
    days_left: daysLeft,
    reason_type: reasonType,
    is_warning: isWarning,
    is_overdue: isOverdue,
  };
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

/**
 * CSV 单元格安全转义：防止 Excel / WPS 公式注入（CWE-1236）
 */
export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  const trimmedStart = str.replace(/^[\uFEFF ]+/, '');
  if (trimmedStart.length > 0 && /^[=+\-@\t\r]/.test(trimmedStart)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function toCsvRow(values: unknown[]): string {
  return values.map(escapeCsvCell).join(',');
}
