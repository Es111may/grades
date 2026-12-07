// История 9-Box (07.12.2026) — положение человека в матрице на дату. Чистый
// модуль, без Prisma: строки читает lib/matrixHistoryDb, пишет
// /api/team-matrix/[userId] (строки для записи — matrixHistoryWrites).
//
// Раньше хранилось только текущее положение (TeamMatrixCell), а владельцу
// нужны зарплаты по ячейкам 9-Box на любую дату («Экономика» по годам).
// Задним числом историю не восстановить — учёт с 07.12.2026.
//
// Положение на дату `at` (конец дня по Москве):
//   • у человека есть строки истории — последняя с датой изменения не позже
//     `at`; строка с пустыми оценками — его убрали из матрицы (записи нет);
//     строк до `at` нет — на эту дату его в матрице не было;
//   • строк истории нет (ячейку не трогали с начала учёта) — текущая
//     ячейка, если её дата изменения не позже `at`; раньше — неизвестно,
//     записи нет;
//   • `at` раньше всего, что известно (since), — история дату не покрывает:
//     берём текущее положение всех (mode 'current'), интерфейс это
//     подписывает.
// Даты — календарные по Москве (lib/dates → moscowIsoDate): сервер живёт
// в UTC, и правка в 01:30 по Москве иначе ушла бы во вчера.

import { moscowIsoDate } from './dates';

export type Level3 = 'low' | 'mid' | 'high';
export type Placement = { potential: Level3; performance: Level3 };
export type HistoryRow = {
  userId: number;
  potentialLevel: string | null;
  performanceLevel: string | null;
  /** ISO */
  changedAt: string;
};
export type CurrentCell = {
  userId: number;
  potentialLevel: string;
  performanceLevel: string;
  /** ISO */
  updatedAt: string;
};
export type ResolvedPlacements = {
  byUser: Map<number, Placement>;
  /** 'at' — положение на дату из истории; 'current' — история не покрывает дату (дата раньше начала учёта), взято текущее положение */
  mode: 'at' | 'current';
  /** С какой даты есть хоть какие-то данные о положении (min of changedAt/updatedAt), YYYY-MM-DD; null — матрица пуста */
  since: string | null;
};

const LEVELS: readonly string[] = ['low', 'mid', 'high'];

export function isLevel3(v: unknown): v is Level3 {
  return typeof v === 'string' && LEVELS.includes(v);
}

/** Обе оценки корректны — положение; иначе null (убран из матрицы или мусор). */
function placementOf(potential: string | null, performance: string | null): Placement | null {
  return isLevel3(potential) && isLevel3(performance) ? { potential, performance } : null;
}

/** Момент (ISO) → календарная дата по Москве, YYYY-MM-DD; не дата — null. */
function moscowDay(iso: string): string | null {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : moscowIsoDate(new Date(t));
}

/**
 * Положение в 9-Box каждого человека на дату `at` (YYYY-MM-DD, конец дня по
 * Москве) — правила в шапке файла. Строки с одинаковым моментом изменения
 * берутся в порядке входа (последняя — позже): loadPlacementData отдаёт их
 * по id.
 */
export function resolvePlacements(history: HistoryRow[], current: CurrentCell[], at: string): ResolvedPlacements {
  let since: string | null = null;

  // История по людям, по моменту изменения
  const rowsByUser = new Map<number, Array<{ t: number; day: string; placement: Placement | null }>>();
  for (const r of history) {
    const t = Date.parse(r.changedAt);
    if (Number.isNaN(t)) continue;
    const day = moscowIsoDate(new Date(t));
    if (since === null || day < since) since = day;
    const list = rowsByUser.get(r.userId) ?? [];
    list.push({ t, day, placement: placementOf(r.potentialLevel, r.performanceLevel) });
    rowsByUser.set(r.userId, list);
  }

  const cells = current.map((c) => ({
    userId: c.userId,
    day: moscowDay(c.updatedAt),
    placement: placementOf(c.potentialLevel, c.performanceLevel),
  }));
  for (const c of cells) if (c.day !== null && (since === null || c.day < since)) since = c.day;

  const byUser = new Map<number, Placement>();

  // Дата раньше начала учёта — что было тогда, неизвестно: текущее положение
  if (since !== null && at < since) {
    for (const c of cells) if (c.placement) byUser.set(c.userId, c.placement);
    return { byUser, mode: 'current', since };
  }

  for (const [userId, rows] of rowsByUser) {
    // sort стабильный: равные моменты — в порядке входа
    rows.sort((a, b) => a.t - b.t);
    let last: (typeof rows)[number] | null = null;
    for (const r of rows) if (r.day <= at) last = r;
    if (last?.placement) byUser.set(userId, last.placement);
  }
  // Без истории — текущая ячейка, если она уже стояла на эту дату
  for (const c of cells) {
    if (rowsByUser.has(c.userId) || !c.placement || c.day === null || c.day > at) continue;
    byUser.set(c.userId, c.placement);
  }
  return { byUser, mode: 'at', since };
}

// ── Запись ──────────────────────────────────────────────────────────────

/** Строка для prisma.teamMatrixHistory.create; без changedAt — now() в БД. */
export type MatrixHistoryWrite = {
  userId: number;
  potentialLevel: string | null;
  performanceLevel: string | null;
  changedAt?: Date;
  changedById: number | null;
};

/**
 * Какие строки истории дописать при правке 9-Box (/api/team-matrix/[userId]).
 *   • Истории у человека ещё нет, а ячейка есть — сначала «затравка»:
 *     положение до начала учёта с моментом и автором последней правки
 *     ячейки (updatedAt, updatedById), чтобы оно не потерялось.
 *   • next — новое положение (PUT): строка, только если положение
 *     изменилось или ячейки не было. next = null (DELETE): строка с пустыми
 *     оценками, только если ячейка была.
 */
export function matrixHistoryWrites({
  userId,
  existing,
  hasHistory,
  next,
  actorId,
}: {
  userId: number;
  existing: { potentialLevel: string; performanceLevel: string; updatedAt: Date; updatedById: number } | null;
  hasHistory: boolean;
  next: { potentialLevel: string; performanceLevel: string } | null;
  actorId: number;
}): MatrixHistoryWrite[] {
  const rows: MatrixHistoryWrite[] = [];
  if (existing && !hasHistory) {
    rows.push({
      userId,
      potentialLevel: existing.potentialLevel,
      performanceLevel: existing.performanceLevel,
      changedAt: existing.updatedAt,
      changedById: existing.updatedById,
    });
  }
  if (next) {
    const changed =
      !existing ||
      existing.potentialLevel !== next.potentialLevel ||
      existing.performanceLevel !== next.performanceLevel;
    if (changed) {
      rows.push({
        userId,
        potentialLevel: next.potentialLevel,
        performanceLevel: next.performanceLevel,
        changedById: actorId,
      });
    }
  } else if (existing) {
    rows.push({ userId, potentialLevel: null, performanceLevel: null, changedById: actorId });
  }
  return rows;
}
