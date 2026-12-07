export const dynamic = 'force-dynamic';

// Положение человека в 9-Box: PUT — поставить, DELETE — убрать.
// История (07.12.2026, lib/matrixHistory): каждое изменение дописывается в
// team_matrix_history вместе с правкой ячейки, одной транзакцией. Транзакция
// — массивом: интерактивные на удалённой БД отваливаются по таймауту, поэтому
// всё, что нужно для решения (ячейка, есть ли история), читаем до неё.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/session';
import { canManageUsers } from '@/lib/permissions';
import { z } from 'zod';
import { DESIGN_ONLY } from '@/lib/profession';
import { matrixHistoryWrites } from '@/lib/matrixHistory';

const CELL_FOR_HISTORY = {
  potentialLevel: true,
  performanceLevel: true,
  updatedAt: true,
  updatedById: true,
} as const;

const placementSchema = z.object({
  potentialLevel: z.enum(['low', 'mid', 'high']),
  performanceLevel: z.enum(['low', 'mid', 'high']),
});

export async function PUT(req: NextRequest, { params }: { params: { userId: string } }) {
  const me = await getCurrentUser();
  if (!me || !canManageUsers(me.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const userId = parseInt(params.userId, 10);
  if (isNaN(userId)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  }

  const target = await prisma.user.findUnique({
    where: { id: userId, ...DESIGN_ONLY },
    select: { id: true, role: true, active: true },
  });
  if (!target) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (target.role !== 'designer' && target.role !== 'stardiz') {
    return NextResponse.json(
      { error: 'В матрице только дизайнеры и стардизы' },
      { status: 400 },
    );
  }

  const body = await req.json();
  const parsed = placementSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { potentialLevel, performanceLevel } = parsed.data;
  const [existing, historyCount] = await Promise.all([
    prisma.teamMatrixCell.findFirst({ where: { userId, user: DESIGN_ONLY }, select: CELL_FOR_HISTORY }),
    prisma.teamMatrixHistory.count({ where: { userId, user: DESIGN_ONLY } }),
  ]);
  // Затравка с прежним положением (если истории ещё нет) и новое положение,
  // если оно поменялось
  const history = matrixHistoryWrites({
    userId,
    existing,
    hasHistory: historyCount > 0,
    next: { potentialLevel, performanceLevel },
    actorId: me.id,
  });
  const [cell] = await prisma.$transaction([
    prisma.teamMatrixCell.upsert({
      where: { userId },
      update: { potentialLevel, performanceLevel, updatedById: me.id! },
      create: { userId, potentialLevel, performanceLevel, updatedById: me.id! },
      select: {
        userId: true,
        potentialLevel: true,
        performanceLevel: true,
        updatedAt: true,
      },
    }),
    ...history.map((data) => prisma.teamMatrixHistory.create({ data, select: { id: true } })),
  ]);

  return NextResponse.json(cell);
}

export async function DELETE(_req: NextRequest, { params }: { params: { userId: string } }) {
  const me = await getCurrentUser();
  if (!me || !canManageUsers(me.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const userId = parseInt(params.userId, 10);
  if (isNaN(userId)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  }

  // 9-Box — только дизайн (lib/profession)
  const [existing, historyCount] = await Promise.all([
    prisma.teamMatrixCell.findFirst({ where: { userId, user: DESIGN_ONLY }, select: CELL_FOR_HISTORY }),
    prisma.teamMatrixHistory.count({ where: { userId, user: DESIGN_ONLY } }),
  ]);
  // Ячейка была — в историю: затравка (если истории ещё нет) и «убран»
  const history = matrixHistoryWrites({
    userId,
    existing,
    hasHistory: historyCount > 0,
    next: null,
    actorId: me.id,
  });
  await prisma.$transaction([
    prisma.teamMatrixCell.deleteMany({ where: { userId, user: DESIGN_ONLY } }),
    ...history.map((data) => prisma.teamMatrixHistory.create({ data, select: { id: true } })),
  ]);
  return NextResponse.json({ ok: true });
}
