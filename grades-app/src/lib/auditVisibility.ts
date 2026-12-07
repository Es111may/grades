// Что из журнала «Действия» видно зрителю — поверх скоупа по людям.
//
// «Действия» открыты лиду, а в журнал пишутся и деньги: плановый пересмотр
// з/п и премии. Лид видит их только про тех, чьи деньги ему можно видеть
// (lib/compPermissions) — иначе чужая команда или бывший подопечный
// просвечивали бы через журнал. Увольнение и перерывы в работе — только тем,
// кто видит дату увольнения (lib/dismissal, lib/employmentBreaks).
//
// Фильтр отдаётся как условие Prisma, а не фильтром после выборки: иначе
// страница «Загрузить ещё» приходила бы неполной, и клиент решил бы, что
// событий больше нет.
//
// Люди не из дизайна (lib/profession, 0.85.0): записи с целью «такой
// человек» видит только владелец — у остальных их нет вовсе, у админов
// тоже. Список скрытых людей (hiddenUserIds) считает сервер
// (lib/professionAccess → hiddenPersonIds); владельцу он пустой.
//
// Правка настроек «Экономики» (settings_updated: налоговая нагрузка,
// ориентир роста ФОТ, потолок ставки) — только владельцу, как и сама
// «Экономика» (решение владельца 07.12.2026). Признак владельца —
// seesAllProfessions у зрителя; нет признака — не владелец.
//
// Значения action — строками из AUDIT_ACTIONS (lib/audit): чистый модуль
// не должен тянуть за собой Prisma.

import { canViewDismissalDate } from './dismissal';

/** Префиксы денежных событий: planned_raise_* и bonus_*. */
const COMP_ACTION_PREFIXES = ['planned_raise_', 'bonus_'] as const;
const DISMISSAL_UPDATED = 'dismissal_updated';
const EMPLOYMENT_BREAKS_UPDATED = 'employment_breaks_updated';
const SETTINGS_UPDATED = 'settings_updated';

/** seesAllProfessions — владелец, вошедший сам (lib/professionAccess). */
type Viewer = { id: number; role: string; seesAllProfessions?: boolean };

const isOwner = (viewer: Viewer) => viewer.seesAllProfessions === true;

export function isCompAuditAction(action: string): boolean {
  return COMP_ACTION_PREFIXES.some((p) => action.startsWith(p));
}

/**
 * Записи о скрытых людях: цель — человек из hiddenUserIds. Условие — без
 * NOT поверх IN: у записей без цели (targetId null) NOT (… IN …) в SQL
 * даёт NULL, и такие записи пропали бы у всех.
 */
function hiddenTargetsWhere(hiddenUserIds: number[]): Record<string, unknown> | null {
  if (!hiddenUserIds.length) return null;
  return {
    OR: [
      { targetType: { not: 'user' } },
      { targetId: null },
      { targetId: { notIn: hiddenUserIds } },
    ],
  };
}

/**
 * Условие Prisma для AuditLog. `compViewableUserIds` — люди, чьи деньги
 * зрителю можно видеть (посчитаны через canViewCompensation). Админу — без
 * ограничений, кроме скрытых людей (`hiddenUserIds`, не из дизайна) и
 * настроек «Экономики» (не владельцу).
 */
export function auditVisibilityWhere(
  viewer: Viewer,
  compViewableUserIds: number[],
  hiddenUserIds: number[] = [],
): Record<string, unknown> {
  const hidden = hiddenTargetsWhere(hiddenUserIds);
  // Настройки «Экономики» — только владельцу
  const notSettings = isOwner(viewer) ? [] : [{ action: { not: SETTINGS_UPDATED } }];
  if (viewer.role === 'admin') {
    const and = [...notSettings, ...(hidden ? [hidden] : [])];
    return and.length ? { AND: and } : {};
  }
  const and: Record<string, unknown>[] = [
    {
      OR: [
        { NOT: COMP_ACTION_PREFIXES.map((p) => ({ action: { startsWith: p } })) },
        { targetType: 'user', targetId: { in: compViewableUserIds } },
      ],
    },
  ];
  if (!canViewDismissalDate(viewer)) {
    and.push({ action: { not: DISMISSAL_UPDATED } });
    and.push({ action: { not: EMPLOYMENT_BREAKS_UPDATED } });
  }
  and.push(...notSettings);
  if (hidden) and.push(hidden);
  return { AND: and };
}

/**
 * То же правило для одной записи — для проверок и тестов; должно совпадать
 * с auditVisibilityWhere.
 */
export function canSeeAuditEntry(
  viewer: Viewer,
  entry: { action: string; targetType: string; targetId: number | null },
  compViewableUserIds: number[],
  hiddenUserIds: number[] = [],
): boolean {
  if (entry.targetType === 'user' && entry.targetId !== null && hiddenUserIds.includes(entry.targetId)) {
    return false;
  }
  if (entry.action === SETTINGS_UPDATED && !isOwner(viewer)) return false;
  if (viewer.role === 'admin') return true;
  if (isCompAuditAction(entry.action)) {
    const ok =
      entry.targetType === 'user' &&
      entry.targetId !== null &&
      compViewableUserIds.includes(entry.targetId);
    if (!ok) return false;
  }
  if ((entry.action === DISMISSAL_UPDATED || entry.action === EMPLOYMENT_BREAKS_UPDATED) && !canViewDismissalDate(viewer)) {
    return false;
  }
  return true;
}
