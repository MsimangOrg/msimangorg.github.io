import { describe, expect, it } from 'vitest';
import { addMonths, daysBetween, goodDate, isRealDate, lastDay, monthRange, payMonthOf, weekday } from '../src/lib/dates.ts';
import { parseMoney, rand, randCents, randShort } from '../src/lib/money.ts';

describe('money', () => {
  it('reads amounts the way people type them', () => {
    const cases: [string, number | null][] = [
      ['1 250,50', 1250.5], ['R1,250.50', 1250.5], ['R 1 250', 1250], ['1250', 1250], ['-50.00', -50],
      ['\u2212R135', -135], ['12,345', 12345], ['1.234,56', 1234.56], ['0.99', 0.99], ['abc', null], ['', null], ['12.3.4', null],
    ];
    for (const [typed, want] of cases) expect(parseMoney(typed), typed).toBe(want);
  });

  it('takes an amount no family has for a slip of the finger', () => {
    expect(parseMoney('99 999 999.99')).toBe(99999999.99);
    expect(parseMoney('100 000 000')).toBe(null);
    expect(parseMoney('-100000000')).toBe(null);
  });

  it('writes rand', () => {
    expect(rand(7250.37)).toBe('R7,250');
    expect(rand(-1234567)).toBe('\u2212R1,234,567');
    expect(rand(-0.2)).toBe('R0');
    expect(randCents(1234.56)).toBe('R1,234.56');
    expect(randCents(7250)).toBe('R7,250');
    expect([0, 640, 2500, 12500, 65900, 200000, 999999, 1013400, 1250000].map(randShort)).toEqual(['R0', 'R640', 'R2.5k', 'R12.5k', 'R65.9k', 'R200k', 'R1m', 'R1.01m', 'R1.25m']);
  });
});

describe('pay months', () => {
  it('run from the 25th to the 24th', () => {
    expect(payMonthOf('2027-01-25')).toBe('2027-01-25');
    expect(payMonthOf('2027-01-24')).toBe('2026-12-25');
    expect(payMonthOf('2027-02-01')).toBe('2027-01-25');
    expect(lastDay('2027-01-25')).toBe('2027-02-24');
    expect(monthRange('2026-12-25')).toBe('25 Dec to 24 Jan');
    expect(addMonths('2026-12-25', 1)).toBe('2027-01-25');
    expect(addMonths('2027-01-25', -1)).toBe('2026-12-25');
  });

  it('takes a payment only on a day that has been, and not in a year like 27', () => {
    const days = ['2027-01-28', '2027-01-29', '2020-01-01', '2019-12-31', '0027-01-20', ''];
    expect(days.map((day) => goodDate(day, '2027-01-28'))).toEqual([true, false, true, false, false, false]);
  });

  it('knows the calendar', () => {
    expect(weekday('2027-04-25')).toBe('Sunday');
    expect(daysBetween('2026-12-26', '2027-01-24')).toBe(29);
    expect(isRealDate(2027, 2, 29)).toBe(false);
    expect(isRealDate(2028, 2, 29)).toBe(true);
  });
});
