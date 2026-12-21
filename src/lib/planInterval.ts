export const PLAN_DURATION_UNITS = ['Day', 'Week', 'Month', 'Year', 'Forever'] as const;
export type PlanDurationUnit = (typeof PLAN_DURATION_UNITS)[number];

const UNIT_ALIASES: Record<string, PlanDurationUnit> = {
  d: 'Day',
  day: 'Day',
  days: 'Day',
  daily: 'Day',
  w: 'Week',
  wk: 'Week',
  wks: 'Week',
  week: 'Week',
  weeks: 'Week',
  weekly: 'Week',
  mo: 'Month',
  mon: 'Month',
  month: 'Month',
  months: 'Month',
  monthly: 'Month',
  y: 'Year',
  yr: 'Year',
  yrs: 'Year',
  year: 'Year',
  years: 'Year',
  yearly: 'Year',
  annual: 'Year',
  annually: 'Year',
  forever: 'Forever',
  lifetime: 'Forever',
  permanent: 'Forever',
};

export interface NormalizedPlanInterval {
  ok: boolean;
  duration: PlanDurationUnit;
  durationValue: number;
  error?: string;
}

function finiteCount(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return undefined;
  return Math.trunc(n);
}

/**
 * Accept the admin select values (Day/Week/Month/Year) and the looser aliases
 * the rest of the product has stored (`1 month`, weekly, yearly, annual).
 * The stored form is always Day, Week, Month, Year, or Forever.
 */
export function normalizePlanInterval(rawDuration: unknown, rawValue?: unknown): NormalizedPlanInterval {
  const text = String(rawDuration ?? '').trim();
  if (!text) {
    return { ok: false, duration: 'Month', durationValue: 1, error: 'Duration is required' };
  }

  const counted = text.match(/^(\d+)\s*([a-z]+)$/i);
  const token = (counted ? counted[2] : text).toLowerCase();
  const embedded = counted ? parseInt(counted[1], 10) : undefined;
  const unit = UNIT_ALIASES[token];
  if (!unit) {
    return {
      ok: false,
      duration: 'Month',
      durationValue: 1,
      error: 'Duration must be day, week, month, year, or forever (weekly/monthly/yearly are accepted)',
    };
  }

  const explicit = finiteCount(rawValue);
  let durationValue = explicit ?? embedded ?? (unit === 'Forever' ? 0 : 1);
  if (embedded && embedded !== durationValue && (explicit === undefined || explicit === 1) && embedded !== 1) {
    durationValue = embedded;
  }
  if (unit === 'Forever') {
    return { ok: true, duration: unit, durationValue: Math.max(0, durationValue) };
  }
  if (!Number.isFinite(durationValue) || durationValue < 1) {
    return { ok: false, duration: unit, durationValue: 1, error: 'Duration value must be a number of at least 1' };
  }
  return { ok: true, duration: unit, durationValue };
}

export function formatPlanDurationLabel(duration: string, durationValue: number): string {
  const normalized = normalizePlanInterval(duration, durationValue);
  if (!normalized.ok) return String(duration || '');
  if (normalized.duration === 'Forever') return 'Forever';
  const unit = normalized.durationValue === 1 ? normalized.duration : `${normalized.duration}s`;
  return `${normalized.durationValue} ${unit}`;
}

/** Week is exactly 7 days. Month and year follow the calendar. */
export function addPlanInterval(start: Date, duration: string, durationValue: number): Date {
  const normalized = normalizePlanInterval(duration, durationValue);
  if (!normalized.ok) {
    throw new Error(normalized.error || 'Invalid billing interval');
  }
  const end = new Date(start.getTime());
  const count = normalized.durationValue;
  switch (normalized.duration) {
    case 'Day':
      end.setUTCDate(end.getUTCDate() + count);
      return end;
    case 'Week':
      end.setUTCDate(end.getUTCDate() + count * 7);
      return end;
    case 'Year':
      end.setUTCFullYear(end.getUTCFullYear() + count);
      return end;
    case 'Forever':
      end.setUTCFullYear(end.getUTCFullYear() + 100);
      return end;
    case 'Month':
    default:
      end.setUTCMonth(end.getUTCMonth() + count);
      return end;
  }
}

export function presentPlan(
  plan: any,
  currency?: { currencyCode?: string; currencySymbol?: string }
) {
  const interval = normalizePlanInterval(plan?.duration, plan?.durationValue);
  const duration = interval.ok ? interval.duration : plan?.duration;
  const durationValue = interval.ok ? interval.durationValue : plan?.durationValue;
  return {
    id: plan?._id?.toString?.() || (plan?.id != null ? String(plan.id) : undefined),
    name: plan?.name,
    duration,
    durationValue,
    durationLabel: formatPlanDurationLabel(plan?.duration, plan?.durationValue ?? 1),
    interval: duration,
    price: plan?.price,
    discount: plan?.discount,
    totalPrice: plan?.totalPrice,
    status: plan?.status,
    description: plan?.description ?? '',
    level: plan?.level,
    currencyCode: currency?.currencyCode,
    currencySymbol: currency?.currencySymbol,
    createdAt: plan?.createdAt,
    updatedAt: plan?.updatedAt,
  };
}

export function readIncomingDuration(body: Record<string, any> | null | undefined): unknown {
  if (!body) return undefined;
  return body.duration ?? body.interval ?? body.billingInterval ?? body.durationType ?? body.period;
}
