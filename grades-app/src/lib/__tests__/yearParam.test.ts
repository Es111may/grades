import { describe, expect, it } from 'vitest';
import { parseYearParam, withYearParam } from '../yearParam';

const YEARS = [2025, 2026];

describe('parseYearParam', () => {
  it('год из списка переключателя', () => {
    expect(parseYearParam('2025', YEARS)).toBe(2025);
    expect(parseYearParam('2026', YEARS)).toBe(2026);
  });

  it('чужой год, мусор и пусто — null (страница возьмёт текущий)', () => {
    for (const raw of ['2024', '2027', '25', '2025.0', ' 2025', '2025abc', '', null, undefined]) {
      expect(parseYearParam(raw, YEARS), String(raw)).toBeNull();
    }
  });
});

describe('withYearParam', () => {
  it('прошлый год — в адрес, остальные параметры и hash остаются', () => {
    expect(withYearParam('/admin/economics?prof=analytics#x', 2025, 2026)).toBe(
      '/admin/economics?prof=analytics&year=2025#x',
    );
  });

  it('текущий год — без параметра', () => {
    expect(withYearParam('/admin/economics?year=2025&prof=research', 2026, 2026)).toBe(
      '/admin/economics?prof=research',
    );
    expect(withYearParam('http://host/admin/economics', 2026, 2026)).toBe('/admin/economics');
  });
});
