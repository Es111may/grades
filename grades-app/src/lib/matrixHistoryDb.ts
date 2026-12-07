// История 9-Box — чтение из БД, только сервер. Правила положения на дату —
// lib/matrixHistory (resolvePlacements), запись — /api/team-matrix/[userId].

import { prisma } from './db';
import { DESIGN_ONLY } from './profession';
import type { CurrentCell, HistoryRow } from './matrixHistory';

/**
 * Строки истории и текущие ячейки 9-Box — для resolvePlacements. Только
 * дизайн (9-Box — дизайнерский вид, DESIGN_ONLY — как в /api/team-matrix).
 * userIds — только эти люди; не задан — все. История — по человеку и
 * моменту, равные моменты — по id (в порядке записи).
 */
export async function loadPlacementData(
  userIds?: number[],
): Promise<{ history: HistoryRow[]; current: CurrentCell[] }> {
  const byUser = userIds ? { userId: { in: userIds } } : {};
  const [history, current] = await Promise.all([
    prisma.teamMatrixHistory.findMany({
      where: { ...byUser, user: DESIGN_ONLY },
      select: { userId: true, potentialLevel: true, performanceLevel: true, changedAt: true },
      orderBy: [{ userId: 'asc' }, { changedAt: 'asc' }, { id: 'asc' }],
    }),
    prisma.teamMatrixCell.findMany({
      where: { ...byUser, user: DESIGN_ONLY },
      select: { userId: true, potentialLevel: true, performanceLevel: true, updatedAt: true },
    }),
  ]);
  return {
    history: history.map((r) => ({ ...r, changedAt: r.changedAt.toISOString() })),
    current: current.map((c) => ({ ...c, updatedAt: c.updatedAt.toISOString() })),
  };
}
