export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/session';
import { canGradeDesigner } from '@/lib/permissions';
import { isGradable, notGradableError } from '@/lib/employment';
import { validateScores } from '@/lib/assessmentScores';
import { DESIGN_ONLY } from '@/lib/profession';

/** Кого грейдируют: для canGradeDesigner и isGradable. */
const designerSelect = {
  leadId: true,
  stardizId: true,
  role: true,
  active: true,
  employmentType: true,
  // Билд без грейдов («Коммуникации») — не грейдируется (lib/employment)
  build: { select: { code: true } },
} as const;

/** GET /api/assessments?designerId=X — get or create draft assessment for current cycle */
export async function GET(req: NextRequest) {
  const me = await getCurrentUser();
  if (!me || (me.role !== 'lead' && me.role !== 'admin')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const designerId = parseInt(req.nextUrl.searchParams.get('designerId') ?? '', 10);
  if (isNaN(designerId)) {
    return NextResponse.json({ error: 'designerId required' }, { status: 400 });
  }

  // GET здесь создаёт черновик — это запись, поэтому права как у оценки:
  // только тот, кто грейдирует этого человека.
  const designer = await prisma.user.findUnique({
    where: { id: designerId, ...DESIGN_ONLY },
    select: designerSelect,
  });
  if (!designer) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (!canGradeDesigner(me, designer)) {
    return NextResponse.json(
      { error: 'Оценивать можно только своих подопечных' },
      { status: 403 },
    );
  }

  const now = new Date();
  const month = now.getMonth() + 1; // 1-12
  const cycle = month <= 6
    ? `${now.getFullYear()}-04`
    : `${now.getFullYear()}-10`;

  // Try to find existing assessment for this cycle
  let assessment = await prisma.assessment.findFirst({
    where: { designerId, cycle, status: { not: 'archived' } },
    orderBy: { createdAt: 'desc' },
    include: { scores: true },
  });

  if (!assessment) {
    if (!isGradable(designer)) {
      return NextResponse.json({ error: notGradableError(designer) }, { status: 400 });
    }
    // Get current matrix version
    const matrix = await prisma.matrixVersion.findFirst({ where: { isCurrent: true } });
    if (!matrix) {
      return NextResponse.json({ error: 'No active matrix' }, { status: 400 });
    }

    assessment = await prisma.assessment.create({
      data: {
        designerId,
        leadId: me.id!,
        matrixVersionId: matrix.id,
        cycle,
        status: 'draft',
      },
      include: { scores: true },
    });
  }

  return NextResponse.json(assessment);
}

/**
 * POST /api/assessments — частичное обновление оценки.
 *
 * Поддерживает два независимых набора полей:
 *   - `scores` — массив { skillId, masteryLevel }, batch-апдейт. Доступно
 *     только для draft-оценки. Используется автосейвом формы.
 *   - `leadComment` — markdown-мнение лида/стардиза. Доступно и для
 *     published — на странице портрета можно дописать или поправить
 *     мнение позже без снятия публикации.
 * Права на оба набора — canGradeDesigner: admin всегда, lead — если ведёт
 * дизайнера, stardiz — если он лид или стардиз этого дизайнера. Баллы —
 * ещё и только грейдируемым (isGradable) и в пределах уровней навыка.
 */
const postSchema = z.object({
  assessmentId: z.number().int(),
  // Каждый элемент может содержать либо masteryLevel, либо flagged,
  // либо оба сразу — обновляем только то, что пришло. Диапазон уровня
  // проверяет validateScores — с понятным текстом ошибки.
  scores: z
    .array(
      z.object({
        skillId: z.number().int(),
        masteryLevel: z.number().optional(),
        flagged: z.boolean().optional(),
      }),
    )
    .max(1000)
    .optional(),
  leadComment: z.string().nullable().optional(),
});

export async function POST(req: NextRequest) {
  const me = await getCurrentUser();
  if (
    !me ||
    !me.id ||
    (me.role !== 'lead' && me.role !== 'admin' && me.role !== 'stardiz')
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Некорректные данные' }, { status: 400 });
  }
  const { assessmentId, scores, leadComment } = parsed.data;

  // Оценки — только у дизайна (lib/profession)
  const assessment = await prisma.assessment.findFirst({
    where: { id: assessmentId, designer: DESIGN_ONLY },
    select: {
      id: true,
      status: true,
      matrixVersionId: true,
      designer: { select: designerSelect },
    },
  });

  if (!assessment || assessment.status === 'archived') {
    return NextResponse.json({ error: 'Assessment not found' }, { status: 404 });
  }

  // И баллы, и мнение пишет только тот, кто грейдирует этого человека:
  // admin, его лид, его стардиз (canGradeDesigner). Раньше баллы мог
  // переписать любой лид или стардиз по одному assessmentId.
  if (!canGradeDesigner(me, assessment.designer)) {
    return NextResponse.json(
      { error: 'Только лид/стардиз этого дизайнера может менять оценку' },
      { status: 403 },
    );
  }

  const wantsScoresUpdate = Array.isArray(scores);
  const wantsLeadCommentUpdate = leadComment !== undefined;

  // scores — только для draft
  if (wantsScoresUpdate && assessment.status === 'published') {
    return NextResponse.json(
      { error: 'Нельзя менять оценки в опубликованной оценке' },
      { status: 400 },
    );
  }

  if (wantsScoresUpdate && scores) {
    // Почасовщик, неактивный и билд без грейдов не грейдируются
    // (lib/employment). Мнение к уже проведённой оценке при этом поправить
    // можно — это не грейдирование.
    if (!isGradable(assessment.designer)) {
      return NextResponse.json({ error: notGradableError(assessment.designer) }, { status: 400 });
    }
    // Навыки — из матрицы этой оценки; уровень — целый от 0 до максимума навыка.
    const skills = await prisma.skill.findMany({
      where: {
        matrixVersionId: assessment.matrixVersionId,
        id: { in: Array.from(new Set(scores.map((s) => s.skillId))) },
      },
      select: { id: true, maxMasteryLevel: true },
    });
    const scoreError = validateScores(scores, skills);
    if (scoreError) {
      return NextResponse.json({ error: scoreError }, { status: 400 });
    }
  }

  if (wantsScoresUpdate && scores) {
    for (const s of scores) {
      const update: { masteryLevel?: number; flagged?: boolean } = {};
      if (typeof s.masteryLevel === 'number') update.masteryLevel = s.masteryLevel;
      if (typeof s.flagged === 'boolean') update.flagged = s.flagged;
      if (Object.keys(update).length === 0) continue;

      try {
        await prisma.assessmentScore.upsert({
          where: {
            assessmentId_skillId: { assessmentId, skillId: s.skillId },
          },
          create: {
            assessmentId,
            skillId: s.skillId,
            masteryLevel: update.masteryLevel ?? 0,
            flagged: update.flagged ?? false,
          },
          update,
        });
      } catch (e) {
        // Fallback: если колонка `flagged` ещё не добавилась в БД
        // (Phase 0.18.2 — миграция могла не успеть применится на инстансе),
        // повторяем upsert без неё, чтобы оценка не терялась.
        const msg = (e as Error).message ?? '';
        const isMissingFlagged =
          msg.includes('flagged') || msg.includes('column') || msg.includes('Unknown arg');
        if (!isMissingFlagged) throw e;
        console.warn('[assessments] retry upsert without flagged:', msg.slice(0, 200));
        await prisma.assessmentScore.upsert({
          where: {
            assessmentId_skillId: { assessmentId, skillId: s.skillId },
          },
          create: {
            assessmentId,
            skillId: s.skillId,
            masteryLevel: update.masteryLevel ?? 0,
          },
          update: { masteryLevel: update.masteryLevel },
        });
      }
    }
  }

  if (wantsLeadCommentUpdate) {
    await prisma.assessment.update({
      where: { id: assessmentId },
      data: { leadComment: leadComment ?? null },
    });
  }

  return NextResponse.json({ ok: true });
}
