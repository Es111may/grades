import { describe, expect, it } from 'vitest';
import {
  matrixHistoryWrites,
  resolvePlacements,
  type CurrentCell,
  type HistoryRow,
} from '../matrixHistory';

// История 9-Box (07.12.2026). Люди и даты выдуманы.
const h = (userId: number, changedAt: string, p: string | null, f: string | null): HistoryRow => ({
  userId,
  potentialLevel: p,
  performanceLevel: f,
  changedAt,
});
const cell = (userId: number, updatedAt: string, p: string, f: string): CurrentCell => ({
  userId,
  potentialLevel: p,
  performanceLevel: f,
  updatedAt,
});
const entries = (r: ReturnType<typeof resolvePlacements>) => Object.fromEntries(r.byUser);

describe('resolvePlacements: без истории — текущая ячейка', () => {
  const current = [cell(1, '2026-03-10T09:00:00.000Z', 'high', 'mid')];

  it('ячейка стояла на дату — её положение', () => {
    const r = resolvePlacements([], current, '2026-06-30');
    expect(r.mode).toBe('at');
    expect(entries(r)).toEqual({ 1: { potential: 'high', performance: 'mid' } });
  });

  it('в сам день правки — уже стоит (конец дня)', () => {
    expect(resolvePlacements([], current, '2026-03-10').byUser.get(1)).toEqual({ potential: 'high', performance: 'mid' });
  });

  it('ячейку поставили позже даты — положения на дату нет', () => {
    const two = [...current, cell(2, '2026-09-01T09:00:00.000Z', 'low', 'low')];
    const r = resolvePlacements([], two, '2026-06-30');
    expect(r.mode).toBe('at');
    expect(entries(r)).toEqual({ 1: { potential: 'high', performance: 'mid' } });
  });
});

describe('resolvePlacements: по истории', () => {
  const history = [
    h(1, '2026-12-07T10:00:00.000Z', 'mid', 'mid'),
    h(1, '2027-02-01T10:00:00.000Z', 'high', 'high'),
    h(1, '2027-05-01T10:00:00.000Z', null, null), // убран из матрицы
    h(1, '2027-08-01T10:00:00.000Z', 'low', 'mid'), // вернули
  ];
  // Текущая ячейка — последняя правка; при истории берётся не она
  const current = [cell(1, '2027-08-01T10:00:00.000Z', 'low', 'mid')];

  it('последняя строка не позже даты', () => {
    expect(resolvePlacements(history, current, '2027-01-31').byUser.get(1)).toEqual({ potential: 'mid', performance: 'mid' });
    expect(resolvePlacements(history, current, '2027-02-01').byUser.get(1)).toEqual({ potential: 'high', performance: 'high' });
    expect(resolvePlacements(history, current, '2027-09-01').byUser.get(1)).toEqual({ potential: 'low', performance: 'mid' });
  });

  it('строка с пустыми оценками — убран: записи нет', () => {
    const r = resolvePlacements(history, current, '2027-06-15');
    expect(r.mode).toBe('at');
    expect(r.byUser.has(1)).toBe(false);
  });

  it('у человека с историей до первой строки — записи нет, даже если учёт уже шёл', () => {
    // Человек 2 известен с 01.01.2027, человека 1 поставили только 01.03
    const rows = [h(2, '2027-01-01T10:00:00.000Z', 'low', 'low'), h(1, '2027-03-01T10:00:00.000Z', 'mid', 'high')];
    const r = resolvePlacements(rows, [], '2027-02-01');
    expect(r.mode).toBe('at');
    expect(entries(r)).toEqual({ 2: { potential: 'low', performance: 'low' } });
  });

  it('порядок строк на входе не важен; равные моменты — последняя по входу', () => {
    const shuffled = [history[2], history[0], history[3], history[1]];
    expect(resolvePlacements(shuffled, current, '2027-02-15').byUser.get(1)).toEqual({ potential: 'high', performance: 'high' });
    const same = [h(3, '2027-01-01T10:00:00.000Z', 'low', 'low'), h(3, '2027-01-01T10:00:00.000Z', 'high', 'low')];
    expect(resolvePlacements(same, [], '2027-01-01').byUser.get(3)).toEqual({ potential: 'high', performance: 'low' });
  });

  it('мусор в оценках — как «нет в матрице», битая дата — строки нет', () => {
    const rows = [h(4, '2027-01-01T10:00:00.000Z', 'mid', 'mid'), h(4, '2027-02-01T10:00:00.000Z', 'mid', 'huge'), h(4, 'не дата', 'high', 'high')];
    expect(resolvePlacements(rows, [], '2027-01-15').byUser.get(4)).toEqual({ potential: 'mid', performance: 'mid' });
    expect(resolvePlacements(rows, [], '2027-03-01').byUser.has(4)).toBe(false);
  });
});

describe('resolvePlacements: затравка', () => {
  it('положение до начала учёта сохраняется: на ранние даты — прежняя ячейка', () => {
    // Ячейку поставили 15.05.2026, учёт начался 07.12.2026 с правки:
    // затравка — прежнее положение с моментом прежней правки
    const history = [
      h(1, '2026-05-15T08:00:00.000Z', 'mid', 'low'), // затравка (changedAt = updatedAt ячейки)
      h(1, '2026-12-07T12:00:00.000Z', 'high', 'mid'),
    ];
    const current = [cell(1, '2026-12-07T12:00:00.000Z', 'high', 'mid')];
    expect(resolvePlacements(history, current, '2026-06-01').byUser.get(1)).toEqual({ potential: 'mid', performance: 'low' });
    expect(resolvePlacements(history, current, '2026-12-07').byUser.get(1)).toEqual({ potential: 'high', performance: 'mid' });
    expect(resolvePlacements(history, current, '2026-06-01').since).toBe('2026-05-15');
  });

  it('без затравки ранняя дата была бы неизвестна', () => {
    const history = [h(1, '2026-12-07T12:00:00.000Z', 'high', 'mid')];
    const current = [cell(1, '2026-12-07T12:00:00.000Z', 'high', 'mid')];
    const r = resolvePlacements(history, current, '2026-06-01');
    expect(r.mode).toBe('current');
  });
});

describe('resolvePlacements: mode и since', () => {
  const history = [h(1, '2026-12-07T10:00:00.000Z', 'mid', 'mid')];
  const current = [cell(1, '2026-12-07T10:00:00.000Z', 'mid', 'mid'), cell(2, '2026-10-01T10:00:00.000Z', 'low', 'high')];

  it('since — самая ранняя дата из истории и ячеек', () => {
    expect(resolvePlacements(history, current, '2026-12-31').since).toBe('2026-10-01');
    expect(resolvePlacements(history, [], '2026-12-31').since).toBe('2026-12-07');
  });

  it('дата раньше since — mode current: текущее положение всех', () => {
    const r = resolvePlacements(history, current, '2026-09-30');
    expect(r.mode).toBe('current');
    expect(entries(r)).toEqual({
      1: { potential: 'mid', performance: 'mid' },
      2: { potential: 'low', performance: 'high' },
    });
  });

  it('в день since — уже mode at', () => {
    const r = resolvePlacements(history, current, '2026-10-01');
    expect(r.mode).toBe('at');
    expect(entries(r)).toEqual({ 2: { potential: 'low', performance: 'high' } });
  });

  it('матрица пуста — since null, mode at, никого', () => {
    const r = resolvePlacements([], [], '2026-12-07');
    expect(r).toEqual({ byUser: new Map(), mode: 'at', since: null });
  });

  it('в current убранные (история с пустой строкой) не попадают — их нет в ячейках', () => {
    const rows = [h(5, '2027-01-01T10:00:00.000Z', 'mid', 'mid'), h(5, '2027-02-01T10:00:00.000Z', null, null)];
    const r = resolvePlacements(rows, [], '2026-01-01');
    expect(r.mode).toBe('current');
    expect(r.byUser.size).toBe(0);
  });
});

describe('resolvePlacements: даты по Москве', () => {
  it('22:30 UTC 07.12 — это уже 08.12 по Москве', () => {
    const history = [
      h(1, '2026-12-01T10:00:00.000Z', 'low', 'low'),
      h(1, '2026-12-07T22:30:00.000Z', 'high', 'high'),
    ];
    expect(resolvePlacements(history, [], '2026-12-07').byUser.get(1)).toEqual({ potential: 'low', performance: 'low' });
    expect(resolvePlacements(history, [], '2026-12-08').byUser.get(1)).toEqual({ potential: 'high', performance: 'high' });
  });

  it('то же для текущей ячейки и since', () => {
    const current = [cell(1, '2026-12-07T22:30:00.000Z', 'mid', 'mid')];
    const r = resolvePlacements([], current, '2026-12-07');
    expect(r.since).toBe('2026-12-08');
    expect(r.mode).toBe('current');
    expect(resolvePlacements([], current, '2026-12-08').mode).toBe('at');
  });
});

describe('matrixHistoryWrites: что дописать в историю', () => {
  const existing = {
    potentialLevel: 'mid',
    performanceLevel: 'low',
    updatedAt: new Date('2026-05-15T08:00:00.000Z'),
    updatedById: 7,
  };
  const seed = {
    userId: 1,
    potentialLevel: 'mid',
    performanceLevel: 'low',
    changedAt: existing.updatedAt,
    changedById: 7,
  };

  it('первая правка после начала учёта: затравка + новое положение', () => {
    expect(
      matrixHistoryWrites({ userId: 1, existing, hasHistory: false, next: { potentialLevel: 'high', performanceLevel: 'mid' }, actorId: 3 }),
    ).toEqual([seed, { userId: 1, potentialLevel: 'high', performanceLevel: 'mid', changedById: 3 }]);
  });

  it('то же положение: только затравка; с историей — ничего', () => {
    const same = { potentialLevel: 'mid', performanceLevel: 'low' };
    expect(matrixHistoryWrites({ userId: 1, existing, hasHistory: false, next: same, actorId: 3 })).toEqual([seed]);
    expect(matrixHistoryWrites({ userId: 1, existing, hasHistory: true, next: same, actorId: 3 })).toEqual([]);
  });

  it('ячейки не было: только новое положение, без затравки', () => {
    expect(
      matrixHistoryWrites({ userId: 1, existing: null, hasHistory: false, next: { potentialLevel: 'low', performanceLevel: 'low' }, actorId: 3 }),
    ).toEqual([{ userId: 1, potentialLevel: 'low', performanceLevel: 'low', changedById: 3 }]);
  });

  it('убрать из матрицы: строка с пустыми оценками, если ячейка была', () => {
    const removed = { userId: 1, potentialLevel: null, performanceLevel: null, changedById: 3 };
    expect(matrixHistoryWrites({ userId: 1, existing, hasHistory: false, next: null, actorId: 3 })).toEqual([seed, removed]);
    expect(matrixHistoryWrites({ userId: 1, existing, hasHistory: true, next: null, actorId: 3 })).toEqual([removed]);
    expect(matrixHistoryWrites({ userId: 1, existing: null, hasHistory: true, next: null, actorId: 3 })).toEqual([]);
  });
});
