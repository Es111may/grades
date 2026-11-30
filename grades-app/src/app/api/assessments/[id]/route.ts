export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/session';
import { DESIGN_ONLY } from '@/lib/profession';
import { calcGrade, type SkillSnapshot, type ScoreInput, type GradeThreshold } from '@/lib/grade';
import { writeAudit, AUDIT_ACTIONS } from '@/lib/audit';
import { canGradeDesigner } from '@/lib/permissions';
import { isGradable, notGradableError } from '@/lib/employment';
import type { BuildCode, GradeCode } from '@/lib/types';

/** POST /api/assessments/[id]/publish */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const me = await getCurrentUser();
  // Stardiz тоже может оценивать своих дизайнеров (UserCard360.canAssess),
  // значит должен мочь и публиковать. Scope — canGradeDesigner ниже.
  if (
    !me ||
    (me.role !== 'lead' && me.role !== 'admin' && me.role !== 'stardiz')
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const assessmentId = parseInt(params.id, 10);
  if (isNaN(assessmentId)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  }

  // Оценки — только у дизайна (lib/profession)
  const assessment = await prisma.assessment.findFirst({
    where: { id: assessmentId, designer: DESIGN_ONLY },
    include: {
      scores: true,
      designer: { include: { build: true } },
      matrixVersion: true,
    },
  });

  if (!assessment || assessment.status === 'archived') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (assessment.status === 'published') {
    return NextResponse.json({ error: 'Already published' }, { status: 400 });
  }
  // Публикует только тот, кто грейдирует этого человека. Раньше scope-проверки
  // здесь не было вовсе: любой лид или стардиз мог опубликовать чужую оценку.
  if (!canGradeDesigner(me, assessment.designer)) {
    return NextResponse.json(
      { error: 'Публиковать можно только оценки своих подопечных' },
      { status: 403 },
    );
  }
  if (!isGradable(assessment.designer)) {
    return NextResponse.json({ error: notGradableError(assessment.designer) }, { status: 400 });
  }

  const buildCode = assessment.designer.build?.code as BuildCode;
  if (!buildCode) {
    return NextResponse.json({ error: 'Designer has no build assigned' }, { status: 400 });
  }

  // Load skills + weights + grades + gates for calculation
  const skills = await prisma.skill.findMany({
    where: { matrixVersionId: assessment.matrixVersionId, active: true },
    include: {
      weights: { where: { buildId: assessment.designer.buildId! } },
      group: { include: { taxonomy: true } },
    },
  });

  const skillSnapshots: SkillSnapshot[] = skills.map((s) => ({
    skillId: s.id,
    taxonomyCode: s.group.taxonomy.code,
    weight: s.weights[0]?.weight ?? 0,
    active: s.active,
  }));

  const scoreInputs: ScoreInput[] = assessment.scores.map((sc) => ({
    skillId: sc.skillId,
    masteryLevel: sc.masteryLevel,
  }));

  const gradeLevels = await prisma.gradeLevel.findMany({
    where: { matrixVersionId: assessment.matrixVersionId },
    include: { gates: { where: { buildId: assessment.designer.buildId! } } },
  });

  const gradeThresholds: GradeThreshold[] = gradeLevels.map((g) => ({
    code: g.code as GradeCode,
    threshold: (g.xpThresholds as Record<string, number>)[buildCode] ?? 0,
    gates: g.gates.map((gate) => ({
      skillId: gate.skillId,
      requiredMastery: gate.requiredMastery,
    })),
  }));

  const result = calcGrade({
    build: buildCode,
    skills: skillSnapshots,
    scores: scoreInputs,
    grades: gradeThresholds,
    gradeFloor: assessment.designer.gradeFloor as GradeCode | null,
  });

  // Build snapshot
  const snapshot = {
    skills: skillSnapshots,
    scores: scoreInputs,
    grades: gradeThresholds,
    result,
  };

  await prisma.assessment.update({
    where: { id: assessmentId },
    data: {
      status: 'published',
      publishedAt: new Date(),
      totalXp: result.totalXp,
      calculatedGrade: result.calculatedGrade,
      effectiveGrade: result.effectiveGrade,
      snapshot: snapshot as unknown as Prisma.InputJsonValue,
    },
  });

  await writeAudit({
    actorId: me.id,
    action: AUDIT_ACTIONS.ASSESSMENT_PUBLISHED,
    targetType: 'assessment',
    targetId: assessmentId,
    extra: { designerId: assessment.designerId },
    after: {
      effectiveGrade: result.effectiveGrade,
      calculatedGrade: result.calculatedGrade,
      totalXp: result.totalXp,
    },
  });

  // Сбрасываем кэш страниц, где этот грейд должен появиться. Без этого
  // admin/lead, открыв `/admin/users` после публикации, мог продолжать
  // видеть stale-данные из Router Cache до hard refresh'а.
  revalidatePath('/admin/users');
  revalidatePath('/lead/assessments');
  revalidatePath(`/lead/portrait`);
  revalidatePath(`/designer`);

  return NextResponse.json({ ok: true, result });
}

/**
 * DELETE /api/assessments/[id]
 *
 * - draft → hard-delete (с каскадом удаляются scores)
 * - published → soft-delete (status='archived'). Так оценка пропадает
 *   из истории/дашборда, но FK от снапшотов и матрицы остаются целыми.
 * - archived → 404 (уже удалена)
 */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const me = await getCurrentUser();
  // Stardiz: тот же scope что lead. Раньше пускались только lead/admin —
  // stardiz получал 403 на нажатии «Удалить черновик» хотя сам и был автором.
  if (
    !me ||
    (me.role !== 'lead' && me.role !== 'admin' && me.role !== 'stardiz')
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const assessmentId = parseInt(params.id, 10);
  if (isNaN(assessmentId)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  }
  const assessment = await prisma.assessment.findFirst({
    where: { id: assessmentId, designer: DESIGN_ONLY },
    include: { designer: { select: { leadId: true, stardizId: true } } },
  });

  if (!assessment || assessment.status === 'archived') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Права — те же, что на оценку (canGradeDesigner). Грейдируемость не
  // проверяем: черновик, оставшийся у ставшего почасовщиком, должно быть
  // можно убрать.
  if (!canGradeDesigner(me, assessment.designer)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const wasPublished = assessment.status === 'published';
  if (wasPublished) {
    await prisma.assessment.update({
      where: { id: assessmentId },
      data: { status: 'archived' },
    });
  } else {
    await prisma.assessment.delete({ where: { id: assessmentId } });
  }

  await writeAudit({
    actorId: me.id,
    action: AUDIT_ACTIONS.ASSESSMENT_DELETED,
    targetType: 'assessment',
    targetId: assessmentId,
    extra: { designerId: assessment.designerId },
    before: {
      status: assessment.status,
      effectiveGrade: assessment.effectiveGrade,
      totalXp: assessment.totalXp,
    },
    reason: wasPublished ? 'soft-delete (archived)' : 'hard-delete (draft)',
  });

  revalidatePath('/admin/users');
  revalidatePath('/lead/assessments');
  revalidatePath(`/lead/portrait`);
  revalidatePath(`/designer`);

  return NextResponse.json({ ok: true });
}
