// Вилки ставок (Phase 23.4) — те, на которые ориентируемся при подборе.
// Источник — «Дэшборд 2026» таблицы Pavel; не менялись 2,5 года, поэтому
// лежат в коде, а не в базе. Суммы — ₽/мес на руки. Вилка лида — 160–240
// с 01.10.2026 (решение Pavel; было 140–220).
//
// Пре-мидл — полугрейд между джун+ и мидлом, своих гейтов у него нет, и
// вилка совпадает с джун+ осознанно (решение Pavel). По правилу цвета
// пре-мидлы поэтому часто оказываются «выше вилки» — это не ошибка.
//
// 0.85.0 — вилки в разрезе профессии (lib/profession): у каждой свои, здесь
// же, в BANDS_BY_PROFESSION. Дизайн — прежние вилки. У аналитики и
// исследований вилок пока нет: уровень (ручной) без вилки, «Экономика»
// показывает фактические ставки. Задать — вписать суммы по кодам
// GRADE_CODES в byGrade нужной профессии.

import { DESIGN, isProfession, type Profession } from './profession';

export type SalaryBand = { min: number; max: number };

/** Вилки профессии: по грейду (уровню) и по роли (лид, стардиз — только дизайн). */
export type ProfessionBands = {
  byGrade: Readonly<Record<string, SalaryBand>>;
  byRole: Readonly<Record<string, SalaryBand>>;
};

const K = 1000;

export const BANDS_BY_PROFESSION: Readonly<Record<Profession, ProfessionBands>> = {
  design: {
    byGrade: {
      junior: { min: 55 * K, max: 75 * K },
      junior_plus: { min: 75 * K, max: 100 * K },
      premiddle: { min: 75 * K, max: 100 * K },
      middle: { min: 100 * K, max: 120 * K },
      middle_plus: { min: 120 * K, max: 140 * K },
      senior: { min: 140 * K, max: 160 * K },
    },
    byRole: {
      stardiz: { min: 140 * K, max: 180 * K },
      lead: { min: 160 * K, max: 240 * K },
    },
  },
  // Вилок пока нет (решение владельца 30.11.2026) — задаются здесь же
  analytics: { byGrade: {}, byRole: {} },
  research: { byGrade: {}, byRole: {} },
};

/** Есть ли у профессии хоть одна вилка. */
export function hasBands(profession: Profession): boolean {
  const b = BANDS_BY_PROFESSION[profession];
  return Object.keys(b.byGrade).length > 0 || Object.keys(b.byRole).length > 0;
}

/**
 * Профессия для вилки по строке человека: незнакомая — null (без вилки),
 * а не дизайн.
 */
export function bandProfession(p: { profession?: string | null }): Profession | null {
  return isProfession(p.profession) ? p.profession : null;
}

/**
 * Вилка человека: у лида и стардиза — по роли, у дизайнера — по грейду; у
 * людей не из дизайна — по ручному уровню (grade) в вилках их профессии.
 * Почасовщика в вилку не сверяем. Нет грейда (испыталка без оценки) — нет
 * вилки. profession не передан — дизайн (прежние вызовы); null — профессия
 * неизвестна, вилки нет.
 */
export function bandFor(u: {
  role: string;
  grade: string | null;
  employmentType?: string | null;
  profession?: Profession | null;
}): SalaryBand | null {
  if (u.employmentType === 'hourly') return null;
  const profession = u.profession === undefined ? DESIGN : u.profession;
  if (!profession) return null;
  const bands = BANDS_BY_PROFESSION[profession];
  if (bands.byRole[u.role]) return bands.byRole[u.role];
  if (u.role === 'designer' && u.grade) return bands.byGrade[u.grade] ?? null;
  return null;
}

export type BandState = 'above' | 'within' | 'below';

/**
 * Правило цвета Pavel: красный — выше вилки, зелёный — в вилке или ниже.
 * «Ниже» различаем для подписи, но тревогой не считаем.
 */
export function bandState(salary: number, band: SalaryBand): BandState {
  if (salary > band.max) return 'above';
  if (salary < band.min) return 'below';
  return 'within';
}
