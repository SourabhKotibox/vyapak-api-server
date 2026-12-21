import assert from 'node:assert/strict';
import test from 'node:test';
import { addPlanInterval, normalizePlanInterval, presentPlan } from './planInterval';
import { buildSubscriptionPlanUpdate } from './planUpdate';

const start = new Date('2026-01-15T00:00:00.000Z');

test('create and update accept every billing interval alias and store one form', () => {
  const cases: Array<[string, string]> = [
    ['Day', 'Day'],
    ['day', 'Day'],
    ['daily', 'Day'],
    ['Week', 'Week'],
    ['week', 'Week'],
    ['weekly', 'Week'],
    ['Month', 'Month'],
    ['month', 'Month'],
    ['monthly', 'Month'],
    ['1 month', 'Month'],
    ['Year', 'Year'],
    ['year', 'Year'],
    ['yearly', 'Year'],
    ['annual', 'Year'],
  ];

  for (const [input, expected] of cases) {
    const created = normalizePlanInterval(input, 1);
    assert.equal(created.ok, true, input);
    assert.equal(created.duration, expected, input);

    const updated = buildSubscriptionPlanUpdate(
      { duration: input, durationValue: input === '1 month' ? 1 : 2 },
      { name: 'Gold', price: 10, discount: 0, duration: '1 month', durationValue: 1 }
    );
    assert.equal(updated.error, undefined, input);
    assert.equal(updated.updateData.duration, expected, input);
    assert.equal(updated.updateData.durationValue, input === '1 month' ? 1 : 2, input);
  }
});

test('legacy "1 month" is returned as Month so the admin select matches', () => {
  const view = presentPlan({
    _id: { toString: () => 'abc' },
    name: 'Basic',
    duration: '1 month',
    durationValue: 1,
    price: 149,
    discount: 0,
    totalPrice: 149,
    status: true,
    description: '',
    level: 2,
  });
  assert.equal(view.duration, 'Month');
  assert.equal(view.interval, 'Month');
  assert.equal(view.durationValue, 1);
  assert.equal(view.durationLabel, '1 Month');
});

test('interval aliases on update replace a stored month label', () => {
  const week = buildSubscriptionPlanUpdate(
    { interval: 'weekly', durationValue: 1 },
    { name: 'Gold', price: 10, discount: 0, duration: '1 month', durationValue: 1 }
  );
  assert.equal(week.updateData.duration, 'Week');

  const year = buildSubscriptionPlanUpdate(
    { billingInterval: 'yearly' },
    { name: 'Gold', price: 10, discount: 0, duration: 'Month', durationValue: 1 }
  );
  assert.equal(year.updateData.duration, 'Year');
  assert.equal(year.updateData.durationValue, 1);
});

test('expiry uses 7-day weeks and calendar months and years', () => {
  assert.equal(addPlanInterval(start, 'Day', 10).toISOString(), '2026-01-25T00:00:00.000Z');
  assert.equal(addPlanInterval(start, 'weekly', 1).toISOString(), '2026-01-22T00:00:00.000Z');
  assert.equal(addPlanInterval(start, 'Week', 2).toISOString(), '2026-01-29T00:00:00.000Z');
  assert.equal(addPlanInterval(start, '1 month', 1).toISOString(), '2026-02-15T00:00:00.000Z');
  assert.equal(addPlanInterval(start, 'monthly', 3).toISOString(), '2026-04-15T00:00:00.000Z');
  assert.equal(addPlanInterval(start, 'Year', 1).toISOString(), '2027-01-15T00:00:00.000Z');
  assert.equal(addPlanInterval(start, 'yearly', 2).toISOString(), '2028-01-15T00:00:00.000Z');
  assert.equal(addPlanInterval(start, 'annual', 1).toISOString(), '2027-01-15T00:00:00.000Z');
});

test('an unknown interval is rejected instead of being stored as a month', () => {
  const updated = buildSubscriptionPlanUpdate(
    { duration: 'quarter' },
    { name: 'Gold', price: 10, discount: 0, duration: 'Month', durationValue: 1 }
  );
  assert.match(updated.error || '', /day, week, month, year/i);
  assert.equal(updated.updateData.duration, undefined);
});
