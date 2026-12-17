import { normalizePlanInterval, readIncomingDuration } from './planInterval';

export function parseBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value !== 0 : undefined;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'active', 'on'].includes(v)) return true;
    if (['false', '0', 'no', 'inactive', 'off'].includes(v)) return false;
  }
  return undefined;
}

function finiteNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : parseFloat(String(value));
  return Number.isFinite(n) ? n : undefined;
}

export interface PlanUpdateResult {
  error?: string;
  updateData: Record<string, unknown>;
}

/**
 * Build a partial subscription-plan update from the admin payload.
 * String status values such as "false" stay false (a bare !! cast would not).
 */
export function buildSubscriptionPlanUpdate(
  body: any,
  existing: { name?: string; price?: number; discount?: number; duration?: string; durationValue?: number } | null | undefined
): PlanUpdateResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body is required', updateData: {} };
  }

  const updateData: Record<string, unknown> = {};

  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) return { error: 'Plan name is required', updateData: {} };
    updateData.name = name;
  }
  if (body.description !== undefined) updateData.description = String(body.description ?? '');

  const incomingDuration = readIncomingDuration(body);
  if (incomingDuration !== undefined || body.durationValue !== undefined) {
    const normalized = normalizePlanInterval(
      incomingDuration !== undefined ? incomingDuration : existing?.duration,
      body.durationValue !== undefined ? body.durationValue : existing?.durationValue
    );
    if (!normalized.ok) return { error: normalized.error || 'Invalid duration', updateData: {} };
    updateData.duration = normalized.duration;
    updateData.durationValue = normalized.durationValue;
  }
  if (body.level !== undefined) {
    const n = finiteNumber(body.level);
    if (n === undefined || n < 1) return { error: 'Level must be a number of at least 1', updateData: {} };
    updateData.level = Math.round(n);
  }
  if (body.price !== undefined) {
    const n = finiteNumber(body.price);
    if (n === undefined || n < 0) return { error: 'Price must be a number of at least 0', updateData: {} };
    updateData.price = n;
  }
  if (body.discount !== undefined) {
    const n = finiteNumber(body.discount);
    if (n === undefined) return { error: 'Discount must be a number between 0 and 100', updateData: {} };
    updateData.discount = Math.max(0, Math.min(100, n));
  }
  if (body.status !== undefined) {
    const status = parseBoolean(body.status);
    if (status === undefined) return { error: 'Status must be true or false', updateData: {} };
    updateData.status = status;
  }

  const finalName = String(updateData.name !== undefined ? updateData.name : existing?.name || '');
  if (finalName.toLowerCase() === 'free') {
    updateData.status = true;
  }

  if (updateData.price !== undefined || updateData.discount !== undefined) {
    const currentPrice = (updateData.price !== undefined ? updateData.price : existing?.price) as number | undefined;
    const currentDiscount = (updateData.discount !== undefined ? updateData.discount : existing?.discount) as number | undefined;
    if (typeof currentPrice === 'number' && typeof currentDiscount === 'number') {
      updateData.totalPrice = Math.round(currentPrice * (1 - currentDiscount / 100) * 100) / 100;
    }
  }

  return { updateData };
}
