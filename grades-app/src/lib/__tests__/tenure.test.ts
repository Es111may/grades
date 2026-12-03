import { describe, expect, it } from 'vitest';
import {
  addGap,
  calendarDiff,
  formatMonthsShort,
  formatTenure,
  formatTenureShort,
  netTenureMonths,
  personTenureMonths,
  personTenureShort,
  sumGaps,
  tenureMonths,
  tenureUntil,
} from '../tenure';

// Полдень UTC — один и тот же календарный день и в UTC, и в Москве
const NOW = new Date('2026-12-03T12:00:00.000Z');
const iso = (d: string) => `${d}T00:00:00.000Z`;

describe('tenureMonths — прежнее правило', () => {
  it('календарные месяцы: месяц прошёл, когда наступило то же число', () => {
    expect(tenureMonths(iso('2024-03-10'), null, NOW)).toBe(32);
    expect(tenureMonths(iso('2024-03-03'), null, NOW)).toBe(33);
    expect(tenureMonths(iso('2024-03-04'), null, NOW)).toBe(32);
  });
  it('до даты увольнения, если она есть', () => {
    expect(tenureMonths(iso('2024-01-15'), iso('2025-01-15'), NOW)).toBe(12);
    expect(tenureMonths(iso('2024-01-15'), iso('2025-01-14'), NOW)).toBe(11);
  });
  it('без даты найма — −1', () => {
    expect(tenureMonths(null, null, NOW)).toBe(-1);
  });
});

describe('calendarDiff и addGap', () => {
  it('полные месяцы по правилу стажа и оставшиеся дни', () => {
    expect(calendarDiff('2025-09-01', '2025-11-25')).toEqual({ months: 2, days: 24 });
    expect(calendarDiff('2025-07-01', '2026-01-01')).toEqual({ months: 6, days: 0 });
    expect(calendarDiff(iso('2024-03-10'), iso('2024-03-10'))).toEqual({ months: 0, days: 0 });
    expect(calendarDiff('2025-11-25', '2025-09-01')).toEqual({ months: 0, days: 0 });
  });
  it('конец месяца: 31-го в коротком месяце не бывает', () => {
    expect(calendarDiff('2025-01-31', '2025-02-28')).toEqual({ months: 0, days: 28 });
    expect(calendarDiff('2025-01-31', '2025-03-02')).toEqual({ months: 1, days: 2 });
    expect(addGap(iso('2025-01-31'), { months: 1, days: 0 })).toBe(iso('2025-02-28'));
  });
  it('addGap — месяцы, потом дни; через год; время суток сохраняется', () => {
    expect(addGap(iso('2020-03-10'), { months: 2, days: 24 })).toBe(iso('2020-06-03'));
    expect(addGap(iso('2025-11-15'), { months: 3, days: 0 })).toBe(iso('2026-02-15'));
    expect(addGap('2024-02-28T09:30:00.000Z', { months: 0, days: 2 })).toBe('2024-03-01T09:30:00.000Z');
  });
  it('sumGaps — месяцы к месяцам, дни к дням', () => {
    expect(sumGaps([{ months: 2, days: 24 }, { months: 1, days: 22 }])).toEqual({ months: 3, days: 46 });
    expect(sumGaps([])).toEqual({ months: 0, days: 0 });
  });
});

describe('netTenureMonths — без перерывов', () => {
  it('без перерывов — ровно tenureMonths', () => {
    for (const h of ['2020-02-29', '2023-03-31', '2024-01-01', '2026-11-30']) {
      for (const gap of [null, { months: 0, days: 0 }]) {
        expect(netTenureMonths(iso(h), null, gap, NOW)).toBe(tenureMonths(iso(h), null, NOW));
        expect(netTenureMonths(iso(h), iso('2026-06-15'), gap, NOW)).toBe(tenureMonths(iso(h), iso('2026-06-15'), NOW));
      }
    }
  });
  it('найм откладывается на длину перерыва', () => {
    // Найм 10.03.2020, перерыв 2 мес 24 дн → как будто найм 03.06.2020
    expect(tenureMonths(iso('2020-03-10'), null, NOW)).toBe(80);
    expect(netTenureMonths(iso('2020-03-10'), null, { months: 2, days: 24 }, NOW)).toBe(78);
  });
  it('полгода работы, полгода перерыва, полгода работы — ровно год', () => {
    const gap = calendarDiff('2025-07-01', '2026-01-01');
    expect(netTenureMonths(iso('2025-01-01'), iso('2026-07-01'), gap, NOW)).toBe(12);
  });
  it('перерывы съели всё окно — 0, а не «нет даты найма»', () => {
    expect(netTenureMonths(iso('2026-11-01'), null, { months: 14, days: 0 }, NOW)).toBe(0);
  });
  it('без даты найма — −1, перерывы не важны', () => {
    expect(netTenureMonths(null, null, { months: 1, days: 0 }, NOW)).toBe(-1);
  });
});

describe('personTenureMonths', () => {
  const hiredAt = iso('2021-05-20');
  it('активный — до сегодня, с перерывами', () => {
    expect(personTenureMonths({ hiredAt, active: true }, NOW)).toBe(66);
    expect(personTenureMonths({ hiredAt, active: true, breakGap: { months: 3, days: 0 } }, NOW)).toBe(63);
  });
  it('неактивный — до увольнения, если она видна', () => {
    const u = { hiredAt, active: false, dismissedAt: iso('2023-05-20') };
    expect(personTenureMonths(u, NOW)).toBe(24);
    expect(tenureUntil(u)).toBe(iso('2023-05-20'));
  });
  it('почасовщик работает — стаж до сегодня, дата «выведен из штата» не обрезает', () => {
    const hourly = { hiredAt, active: true, dismissedAt: iso('2023-05-20') };
    expect(personTenureMonths(hourly, NOW)).toBe(66);
  });
});

describe('форматы', () => {
  it('formatMonthsShort', () => {
    expect(formatMonthsShort(0)).toBe('<1 мес');
    expect(formatMonthsShort(-3)).toBe('<1 мес');
    expect(formatMonthsShort(3)).toBe('3 мес');
    expect(formatMonthsShort(12)).toBe('1 г');
    expect(formatMonthsShort(22)).toBe('1 г 10 мес');
  });
  it('formatTenureShort — прежний вывод', () => {
    expect(formatTenureShort(null, null, NOW)).toBeNull();
    expect(formatTenureShort(iso('2025-01-03'), null, NOW)).toBe('1 г 11 мес');
    expect(formatTenureShort(iso('2026-11-20'), null, NOW)).toBe('<1 мес');
  });
  it('personTenureShort — без перерывов', () => {
    expect(personTenureShort({ hiredAt: null, active: true }, NOW)).toBeNull();
    expect(personTenureShort({ hiredAt: iso('2025-01-03'), active: true }, NOW)).toBe('1 г 11 мес');
    expect(personTenureShort({ hiredAt: iso('2025-01-03'), active: true, breakGap: { months: 2, days: 0 } }, NOW)).toBe(
      '1 г 9 мес',
    );
  });
  it('formatTenure — колонка', () => {
    expect(formatTenure(-1)).toBe('—');
    expect(formatTenure(0)).toBe('<1 мес.');
    expect(formatTenure(27)).toBe('2 года 3 мес.');
  });
});
