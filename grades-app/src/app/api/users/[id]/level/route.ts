/**
 * PUT /api/users/[id]/level { level: GradeCode | null } — уровень вручную у
 * человека не из дизайна (0.85.0, lib/profession). Шкала — GRADE_CODES, как у
 * дизайнеров; у самих дизайнеров уровень считает оценка, здесь его нет.
 *
 * Права: только владелец (главный админ, вошедший сам). Остальным человека
 * не из дизайна нет вовсе — 404; дизайнеру уровень вручную не ставится — 403.
 * Каждое изменение — в «Действия» (manual_grade_changed) одной транзакцией с
 * правкой; запись видит только владелец (lib/auditVisibility).
 */

export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/session';
import { AUDIT_ACTIONS } from '@/lib/auditShared';
import { MANUAL_GRADE_CODES, canSetManualGrade, visibleUsersWhere } from '@/lib/profession';
import { loadProfessionViewer } from '@/lib/professionAccess';
import type { GradeCode } from '@/lib/types';

const bodySchema = z
  .object({
    level: z.enum(MANUAL_GRADE_CODES as [GradeCode, ...GradeCode[]]).nullable(),
  })
  .strict();

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const me = await getCurrentUser();
  if (!me?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = parseInt(params.id, 10);
  if (isNaN(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const pv = await loadProfessionViewer(me);
  const target = await prisma.user.findUnique({
    where: { id, ...visibleUsersWhere(pv) },
    select: { id: true, profession: true, manualGrade: true },
  });
  if (!target) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!canSetManualGrade(pv, target)) {
    return NextResponse.json(
      { error: 'Уровень вручную ставит владелец — и только людям не из дизайна' },
      { status: 403 },
    );
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Некорректный уровень' }, { status: 400 });
  const level = parsed.data.level;

  if (level === target.manualGrade) return NextResponse.json({ manualGrade: level });

  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { manualGrade: level } }),
    prisma.auditLog.create({
      data: {
        actorId: me.id,
        action: AUDIT_ACTIONS.MANUAL_GRADE_CHANGED,
        targetType: 'user',
        targetId: id,
        details: { before: target.manualGrade, after: level },
      },
    }),
  ]);
  return NextResponse.json({ manualGrade: level });
}
