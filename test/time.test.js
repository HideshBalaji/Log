import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDay, isValidDay, isValidTimeZone, localDay, localTime, parseClock, parseDayInput, shiftDay } from '../src/time.js';

test('localDay and localTime follow the timezone, not the server clock', () => {
  const instant = new Date('2026-11-29T20:00:00Z');
  assert.equal(localDay(instant, 'UTC'), '2026-11-29');
  assert.equal(localDay(instant, 'Asia/Tokyo'), '2026-11-30');
  assert.equal(localDay(instant, 'America/Los_Angeles'), '2026-11-29');
  assert.equal(localTime(instant, 'Asia/Kolkata'), '01:30');
  assert.equal(localTime(new Date('2026-11-29T00:05:00Z'), 'UTC'), '00:05');
});

test('isValidTimeZone', () => {
  assert.ok(isValidTimeZone('Europe/London'));
  assert.ok(isValidTimeZone('UTC'));
  assert.ok(!isValidTimeZone('Mars/Olympus'));
  assert.ok(!isValidTimeZone(''));
});

test('shiftDay crosses month, year and leap-day boundaries', () => {
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftDay('2028-03-01', -1), '2028-02-29');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
});

test('isValidDay rejects impossible dates', () => {
  assert.ok(isValidDay('2026-02-28'));
  assert.ok(!isValidDay('2026-02-30'));
  assert.ok(!isValidDay('26-02-01'));
});

test('parseDayInput', () => {
  const today = '2026-11-29';
  assert.equal(parseDayInput(null, today), today);
  assert.equal(parseDayInput('Today', today), today);
  assert.equal(parseDayInput('yesterday', today), '2026-11-28');
  assert.equal(parseDayInput('-3', today), '2026-11-26');
  assert.equal(parseDayInput('2026/01/05', today), '2026-01-05');
  assert.equal(parseDayInput('last tuesday', today), null);
  assert.equal(parseDayInput('2026-13-01', today), null);
});

test('parseClock', () => {
  assert.equal(parseClock('21:30'), '21:30');
  assert.equal(parseClock('9:05'), '09:05');
  assert.equal(parseClock('9pm'), '21:00');
  assert.equal(parseClock('12am'), '00:00');
  assert.equal(parseClock('12:15 PM'), '12:15');
  assert.equal(parseClock('7'), '07:00');
  assert.equal(parseClock('24:00'), null);
  assert.equal(parseClock('13pm'), null);
  assert.equal(parseClock('9:75'), null);
  assert.equal(parseClock('soon'), null);
});

test('formatDay', () => {
  assert.equal(formatDay('2026-11-29'), 'Sunday, 29 November 2026');
});
