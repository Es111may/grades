import { describe, expect, it } from 'vitest';
import {
  MAX_BREAKS,
  breakDay,
  breakGapWithin,
  breakHint,
  breakLines,
  breakPairs,
  breaksForViewer,
  checkBreaks,
  lastReturnedAt,
  normalizeBreaks,
  sameBreaks,
  splitStint,
} from '../employmentBreaks';
import { netTenureMonths, personTenureMonths, tenureMonths } from '../tenure';

// Выдуманный человек: найм 10.03.2020, ушёл 01.09.2025, вернулся 25.11.2025
const NOW = new Date('2026-12-03T12:00:00.000Z');
const TODAY = '2026-12-03';
const HIRED = '2020-03-10';
const B1 = { leftAt: '2025-09-01', returnedAt: '2025-11-25' };
const B2 = { leftAt: '2026-02-10', returnedAt: '2026-04-01' };

describe('breakDay', () => {
  it('день как есть, момент — по UTC, Date — тоже', () => {
    expect(breakDay('2025-09-01')).toBe('2025-09-01');
    expect(breakDay('2025-09-01T00:00:00.000Z')).toBe('2025-09-01');
    expect(breakDay(new Date('2025-09-01T00:00:00.000Z'))).toBe('2025-09-01');
  });
  it('не дата — null; 30 февраля не бывает', () => {
    expect(breakDay('')).toBeNull();
    expect(breakDay(null)).toBeNull();
    expect(breakDay('01.09.2025')).toBeNull();
    expect(breakDay('2026-02-30')).toBeNull();
    expect(breakDay(new Date('nope'))).toBeNull();
  });
});

const gap = (months: number, days: number) => ({ months, days });

describe('breakGapWithin', () => {
  it('перерыв — полные месяцы и дни от ухода до возвращения, перерывы складываются', () => {
    expect(breakGapWithin([B1], HIRED, TODAY)).toEqual(gap(2, 24));
    // 01.09–25.11 — 2 мес 24 дн; 10.02–01.04 — 1 мес 22 дн
    expect(breakGapWithin([B2, B1], HIRED, TODAY)).toEqual(gap(3, 46));
  });
  it('нет перерывов — нули', () => {
    expect(breakGapWithin([], HIRED, TODAY)).toEqual(gap(0, 0));
    expect(breakGapWithin(null, HIRED, TODAY)).toEqual(gap(0, 0));
  });
  it('выступающее за окно обрезается: до найма и после увольнения не считаются', () => {
    expect(breakGapWithin([{ leftAt: '2020-03-01', returnedAt: '2020-03-20' }], HIRED, TODAY)).toEqual(gap(0, 10));
    expect(breakGapWithin([B1], HIRED, '2025-10-01')).toEqual(gap(1, 0));
    expect(breakGapWithin([B1], HIRED, '2025-08-01')).toEqual(gap(0, 0));
    // Даты найма нет — слева не режем
    expect(breakGapWithin([B1], null, TODAY)).toEqual(gap(2, 24));
  });
  it('пересекающиеся (противоречивые данные) — без двойного счёта', () => {
    expect(breakGapWithin([B1, { leftAt: '2025-10-01', returnedAt: '2025-12-01' }], HIRED, TODAY)).toEqual(gap(3, 0));
  });
  it('Date из БД', () => {
    const fromDb = [{ leftAt: new Date(`${B1.leftAt}T00:00:00Z`), returnedAt: new Date(`${B1.returnedAt}T00:00:00Z`) }];
    expect(breakGapWithin(fromDb, new Date(`${HIRED}T00:00:00Z`), TODAY)).toEqual(gap(2, 24));
  });
});

describe('стаж без перерывов — итог', () => {
  const hiredAt = `${HIRED}T00:00:00.000Z`;
  it('найм 10.03.2020, перерыв 01.09–25.11.2025: 6 г 8 мес → 6 г 6 мес', () => {
    expect(personTenureMonths({ hiredAt, active: true }, NOW)).toBe(80);
    const breakGap = breakGapWithin([B1], HIRED, TODAY);
    expect(personTenureMonths({ hiredAt, active: true, breakGap }, NOW)).toBe(78);
  });
  it('стаж без перерывов + перерывы из подсказки = стаж от даты найма', () => {
    const breakGap = breakGapWithin([B1, B2], HIRED, TODAY);
    const net = personTenureMonths({ hiredAt, active: true, breakGap }, NOW);
    expect(net).toBe(76);
    expect(breakHint([B1, B2])).toBe('перерывы 4 мес');
    expect(net + 4).toBe(tenureMonths(hiredAt, null, NOW));
  });
  it('стаж = сумма периодов: полгода, полгода перерыва, полгода (уволен) — год', () => {
    const b = { leftAt: '2025-07-01', returnedAt: '2026-01-01' };
    const g = breakGapWithin([b], '2025-01-01', '2026-07-01');
    expect(netTenureMonths('2025-01-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z', g, NOW)).toBe(12);
    expect(breakHint([b])).toBe('перерыв 6 мес');
  });
});

describe('normalizeBreaks, sameBreaks, lastReturnedAt, breakPairs', () => {
  it('по дате ухода, мусор отброшен', () => {
    expect(normalizeBreaks([B2, B1, { leftAt: 'x', returnedAt: '2026-01-01' }, { leftAt: '2026-05-01', returnedAt: '2026-05-01' }])).toEqual([B1, B2]);
  });
  it('тот же набор — без учёта порядка и формата дат', () => {
    expect(sameBreaks([B1, B2], [B2, { leftAt: `${B1.leftAt}T00:00:00.000Z`, returnedAt: B1.returnedAt }])).toBe(true);
    expect(sameBreaks([B1], [B1, B2])).toBe(false);
    expect(sameBreaks([], [])).toBe(true);
  });
  it('последнее возвращение', () => {
    expect(lastReturnedAt([B2, B1])).toBe('2026-04-01');
    expect(lastReturnedAt([])).toBeNull();
  });
  it('пары дат для «Действий»', () => {
    expect(breakPairs([B2, B1])).toEqual([
      ['2025-09-01', '2025-11-25'],
      ['2026-02-10', '2026-04-01'],
    ]);
  });
});

describe('checkBreaks', () => {
  const ctx = { hiredAt: `${HIRED}T00:00:00.000Z`, active: true, dismissedAt: null, today: TODAY };
  const err = (r: ReturnType<typeof checkBreaks>) => ('error' in r ? r.error : null);

  it('правильные — днями, по дате ухода', () => {
    expect(checkBreaks([B2, { leftAt: `${B1.leftAt}T00:00:00.000Z`, returnedAt: B1.returnedAt }], ctx)).toEqual({
      breaks: [B1, B2],
    });
    expect(checkBreaks([], ctx)).toEqual({ breaks: [] });
  });
  it('обе даты обязательны и должны быть датами', () => {
    expect(err(checkBreaks([{ leftAt: B1.leftAt, returnedAt: '' }], ctx))).toBe('У перерыва нужны обе даты — ухода и возвращения');
    expect(err(checkBreaks([{ leftAt: '2025-13-01', returnedAt: B1.returnedAt }], ctx))).toBe('Некорректная дата перерыва');
  });
  it('возвращение позже ухода', () => {
    expect(err(checkBreaks([{ leftAt: B1.returnedAt, returnedAt: B1.leftAt }], ctx))).toMatch(/возвращение должно быть позже ухода$/);
    expect(err(checkBreaks([{ leftAt: B1.leftAt, returnedAt: B1.leftAt }], ctx))).toMatch(/позже ухода/);
  });
  it('уход не раньше найма; в день найма — можно', () => {
    expect(err(checkBreaks([{ leftAt: '2020-03-09', returnedAt: '2020-05-01' }], ctx))).toMatch(/^Перерыв .+: уход раньше даты найма$/);
    expect(checkBreaks([{ leftAt: HIRED, returnedAt: '2020-05-01' }], ctx)).toHaveProperty('breaks');
    // Даты найма нет — проверять не с чем
    expect(checkBreaks([{ leftAt: '2010-01-01', returnedAt: '2010-02-01' }], { ...ctx, hiredAt: null })).toHaveProperty('breaks');
  });
  it('возвращение — не в будущем (по Москве); сегодня — можно', () => {
    expect(err(checkBreaks([{ leftAt: '2026-11-01', returnedAt: '2026-12-04' }], ctx))).toMatch(/возвращение ещё не наступило/);
    expect(checkBreaks([{ leftAt: '2026-11-01', returnedAt: TODAY }], ctx)).toHaveProperty('breaks');
  });
  it('перерывы не пересекаются; вернулся и снова ушёл в тот же день — можно', () => {
    expect(err(checkBreaks([B1, { leftAt: '2025-11-20', returnedAt: '2026-01-10' }], ctx))).toMatch(/^Перерывы .+ пересекаются$/);
    expect(checkBreaks([B1, { leftAt: B1.returnedAt, returnedAt: '2026-01-10' }], ctx)).toHaveProperty('breaks');
  });
  it('неактивный: возвращение не позже увольнения', () => {
    const gone = { ...ctx, active: false, dismissedAt: '2026-03-01T00:00:00.000Z' };
    expect(err(checkBreaks([B2], gone))).toMatch(/возвращение позже даты увольнения$/);
    expect(checkBreaks([B1], gone)).toHaveProperty('breaks');
    expect(checkBreaks([{ leftAt: '2026-02-01', returnedAt: '2026-03-01' }], gone)).toHaveProperty('breaks');
    // Активному (в том числе почасовщику с датой «выведен из штата») дата увольнения не мешает
    expect(checkBreaks([B2], { ...gone, active: true })).toHaveProperty('breaks');
  });
  it('не больше MAX_BREAKS', () => {
    const many = Array.from({ length: MAX_BREAKS + 1 }, (_, i) => ({
      leftAt: `2021-${String((i % 12) + 1).padStart(2, '0')}-01`,
      returnedAt: `2021-${String((i % 12) + 1).padStart(2, '0')}-02`,
    }));
    expect(err(checkBreaks(many, ctx))).toMatch(/слишком много/);
  });
});

describe('breakHint и breakLines', () => {
  it('один перерыв — полные месяцы от ухода до возвращения', () => {
    expect(breakHint([B1])).toBe('перерыв 2 мес');
    expect(breakHint([{ leftAt: '2025-09-01', returnedAt: '2025-12-01' }])).toBe('перерыв 3 мес');
    expect(breakHint([{ leftAt: '2025-09-01', returnedAt: '2025-09-20' }])).toBe('перерыв <1 мес');
    expect(breakHint([{ leftAt: '2023-01-10', returnedAt: '2024-03-10' }])).toBe('перерыв 1 г 2 мес');
  });
  it('несколько — вместе, «перерывы»', () => {
    // 3 мес 46 дн от 01.09.2025 — 16.01.2026: 4 мес
    expect(breakHint([B2, B1])).toBe('перерывы 4 мес');
  });
  it('нет перерывов — null, пусто', () => {
    expect(breakHint([])).toBeNull();
    expect(breakHint(undefined)).toBeNull();
    expect(breakLines([])).toEqual([]);
  });
  it('строки хинта — по перерыву, единый формат дат', () => {
    expect(breakLines([B2, B1])).toEqual([
      'Не работал(а) 1 сент. 2025 — 25 нояб. 2025',
      'Не работал(а) 10 февр. 2026 — 1 апр. 2026',
    ]);
  });
});

describe('breaksForViewer — даты только админу и лиду', () => {
  const person = { hiredAt: new Date(`${HIRED}T00:00:00Z`), active: true, dismissedAt: null };
  const fromDb = [B1].map((b) => ({ leftAt: new Date(`${b.leftAt}T00:00:00Z`), returnedAt: new Date(`${b.returnedAt}T00:00:00Z`) }));

  it('админ и лид — дни и даты', () => {
    for (const role of ['admin', 'lead']) {
      expect(breaksForViewer(fromDb, person, { role }, TODAY)).toEqual({ breakGap: gap(2, 24), employmentBreaks: [B1] });
    }
  });
  it('стардиз, дизайнер, аноним — только дни, ключа с датами нет вовсе', () => {
    for (const me of [{ role: 'stardiz' }, { role: 'designer' }, null]) {
      const r = breaksForViewer(fromDb, person, me, TODAY);
      expect(r).toEqual({ breakGap: gap(2, 24) });
      expect('employmentBreaks' in r).toBe(false);
    }
  });
  it('без перерывов — нули и пустой список (ответ затирает старое в строке)', () => {
    expect(breaksForViewer([], person, { role: 'admin' }, TODAY)).toEqual({ breakGap: gap(0, 0), employmentBreaks: [] });
    expect(breaksForViewer(undefined, person, { role: 'stardiz' }, TODAY)).toEqual({ breakGap: gap(0, 0) });
  });
  it('неактивный — окно до увольнения', () => {
    const gone = { ...person, active: false, dismissedAt: new Date('2025-10-01T00:00:00Z') };
    expect(breaksForViewer(fromDb, gone, { role: 'stardiz' }, TODAY)).toEqual({ breakGap: gap(1, 0) });
  });
});

describe('splitStint — перерыв как уход и новый найм', () => {
  it('без перерывов — период как есть', () => {
    expect(splitStint('2020-03-10', null, [])).toEqual([{ from: '2020-03-10', to: null }]);
    expect(splitStint('2020-03-10', '2026-01-01', undefined)).toEqual([{ from: '2020-03-10', to: '2026-01-01' }]);
  });
  it('перерыв закрывает период днём ухода и открывает новый днём возвращения', () => {
    expect(splitStint('2020-03-10', null, [B2, B1])).toEqual([
      { from: '2020-03-10', to: '2025-09-01' },
      { from: '2025-11-25', to: '2026-02-10' },
      { from: '2026-04-01', to: null },
    ]);
  });
  it('у ушедшего: перерыв после увольнения не действует, внутри — режет', () => {
    expect(splitStint('2020-03-10', '2026-01-15', [B1, B2])).toEqual([
      { from: '2020-03-10', to: '2025-09-01' },
      { from: '2025-11-25', to: '2026-01-15' },
    ]);
  });
  it('перерыв на начале периода переносит найм на возвращение', () => {
    expect(splitStint('2025-10-01', null, [B1])).toEqual([{ from: '2025-11-25', to: null }]);
  });
  it('перерыв до найма не действует', () => {
    expect(splitStint('2026-01-01', null, [B1])).toEqual([{ from: '2026-01-01', to: null }]);
  });
  it('перерыв, вылезающий за увольнение, — период кончается уходом', () => {
    expect(splitStint('2020-03-10', '2025-10-01', [B1])).toEqual([{ from: '2020-03-10', to: '2025-09-01' }]);
  });
});
