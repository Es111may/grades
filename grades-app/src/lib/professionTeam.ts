// «Команда» людей не из дизайна (0.85.0) — строки списка и правила фильтра и
// сортировки. Чистые функции: их берут сервер (admin/users/page.tsx), клиент
// (admin/users/ProfessionTeam) и тесты.
//
// Список видит только владелец (lib/profession). Колонки: имя, должность,
// уровень (вручную), отдел, стаж, «З/п». «Текущие · Все» и поиск — те же правила, что
// у дизайнеров: неактивные — только во «Всех», серыми в конце при любой
// сортировке; поиск — по имени и почте.

import type { PlannedRaiseRow } from '@/components/PlannedRaiseBadge';
import { GRADE_ORDER, type GradeCode } from './types';
import { compareSalaryCells, salaryCell } from './teamSalary';
import { personTenureMonths, type TenureGap } from './tenure';
import type { EmploymentBreak } from './employmentBreaks';
import type { OtherProfession } from './profession';

export type ProfessionRow = {
  id: number;
  email: string;
  fullName: string;
  profession: OtherProfession;
  /** Всегда 'designer' — внутренняя роль без прав (lib/hrRegistry). */
  role: string;
  leadId: number | null;
  /** Должность по позиции HR: «Бизнес-аналитик», «Веб-аналитик»; null — нет. */
  specialty: string | null;
  /** Уровень вручную — код из GRADE_CODES; null — не задан. */
  manualGrade: string | null;
  department: string | null;
  hiredAt: string | null;
  active: boolean;
  avatarUrl: string | null;
  employmentType: string;
  /** Дата увольнения, тип и причина — как у дизайнеров (видит владелец-админ). */
  dismissedAt?: string | null;
  dismissalType?: string | null;
  dismissalReason?: string | null;
  /** Перерывы в работе (0.87.0): длина — для стажа, даты — владельцу-админу (lib/employmentBreaks). */
  breakGap?: TenureGap;
  employmentBreaks?: EmploymentBreak[];
  /** Текущая ставка, ₽ (lib/teamSalary → rowSalary); null — нет данных в HR. */
  salary?: number | null;
  /** Невыполненный плановый пересмотр — бейдж на аватарке. */
  plannedRaise?: PlannedRaiseRow | null;
};

export type ProfessionTeams = Record<OtherProfession, ProfessionRow[]>;

export type PresenceFilter = 'current' | 'all';

/** «Текущие» — только активные; «Все» — с ушедшими. Поиск — по имени и почте. */
export function filterProfessionRows<T extends Pick<ProfessionRow, 'active' | 'fullName' | 'email'>>(
  rows: readonly T[],
  presence: PresenceFilter,
  search: string,
): T[] {
  const q = search.trim().toLowerCase();
  return rows.filter(
    (u) =>
      (presence === 'all' || u.active) &&
      (!q || u.fullName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)),
  );
}

export type ProfessionSortKey = 'name' | 'specialty' | 'level' | 'dept' | 'tenure' | 'salary';

/** Направление по умолчанию при выборе колонки: имя, должность, отдел и стаж — по возрастанию. */
export function defaultSortDir(key: ProfessionSortKey): 'asc' | 'desc' {
  return key === 'level' || key === 'salary' ? 'desc' : 'asc';
}

const levelIndex = (code: string | null) =>
  code && code in GRADE_ORDER ? GRADE_ORDER[code as GradeCode] : -1;

/**
 * Сортировка списка. Неактивные — всегда в конце (как в лидерборде). «З/п»
 * — по правилу колонки «Команды»: ставки, затем «—», затем пустые.
 */
export function sortProfessionRows<T extends ProfessionRow>(
  rows: readonly T[],
  key: ProfessionSortKey,
  dir: 'asc' | 'desc',
  salaryVisible: (u: T) => boolean = () => true,
): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (key === 'salary') {
      return compareSalaryCells(salaryCell(a.salary, salaryVisible(a)), salaryCell(b.salary, salaryVisible(b)), dir);
    }
    let av: number | string;
    let bv: number | string;
    if (key === 'level') {
      av = levelIndex(a.manualGrade);
      bv = levelIndex(b.manualGrade);
    } else if (key === 'specialty') {
      av = (a.specialty ?? '').toLowerCase();
      bv = (b.specialty ?? '').toLowerCase();
    } else if (key === 'dept') {
      av = (a.department ?? '').toLowerCase();
      bv = (b.department ?? '').toLowerCase();
    } else if (key === 'tenure') {
      // Стаж без перерывов в работе (lib/tenure)
      av = personTenureMonths(a);
      bv = personTenureMonths(b);
    } else {
      av = a.fullName.toLowerCase();
      bv = b.fullName.toLowerCase();
    }
    if (av < bv) return -1 * sign;
    if (av > bv) return 1 * sign;
    return a.fullName.localeCompare(b.fullName, 'ru');
  });
}
