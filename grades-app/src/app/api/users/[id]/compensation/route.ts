/**
 * GET /api/users/[id]/compensation — ставка, вилка, история пересмотров,
 * премии и плановый пересмотр (Phase 23.4).
 *
 * Права — на сервере (lib/compPermissions): админ — всех, лид — своих.
 * Стардиз и дизайнер получают 403, суммы им не уходят вообще.
 * Ставки и журнал — из HR-портала; если он недоступен, остальное
 * (премии, плановый пересмотр) всё равно отдаём.
 */

export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/session';
import {
  canEditBonuses,
  canEditPlannedRaise,
  canViewCompensation,
} from '@/lib/compPermissions';
import { buildCompensation, plannedRaiseState } from '@/lib/compensation';
import { fetchHrCompensation } from '@/lib/hrSalary';
import { displayCompensationFor, loadDisplayRates } from '@/lib/salaryOverride';
import { isHourly, isNonGradingBuild } from '@/lib/employment';
import { todayMoscowIso } from '@/lib/dates';
import { isDesign, visibleUsersWhere } from '@/lib/profession';
import { loadProfessionViewer } from '@/lib/professionAccess';
import { bandProfession } from '@/lib/salaryBands';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const me = await getCurrentUser();
  const id = parseInt(params.id, 10);
  if (isNaN(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  // Человек не из дизайна — только владельцу, вошедшему сам (lib/profession):
  // остальным 404, как несуществующего
  const pv = await loadProfessionViewer(me);
  const target = await prisma.user.findUnique({
    where: { id, ...visibleUsersWhere(pv) },
    select: {
      id: true,
      email: true,
      role: true,
      leadId: true,
      active: true,
      employmentType: true,
      profession: true,
      manualGrade: true,
      // Билд без грейдов — вилки по грейду нет, как в «Экономике»
      build: { select: { code: true } },
      plannedRaiseSetAt: true,
      plannedRaiseBaselineAt: true,
      plannedRaiseAt: true,
      plannedRaiseSalary: true,
      plannedRaiseNote: true,
      plannedRaiseSetBy: { select: { fullName: true } },
      bonuses: { orderBy: { paidAt: 'desc' } },
    },
  });
  if (!target) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const viewer = me?.id ? { id: me.id, role: me.role, ...pv } : null;
  if (!canViewCompensation(viewer, target)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Грейд для вилки — из последней опубликованной оценки (уже с учётом floor).
  // HR запрашиваем параллельно: одно от другого не зависит. Ставка — какой
  // её видит этот зритель (lib/salaryOverride), из неё и всё ниже.
  const [lastAssessment, hr] = await Promise.all([
    prisma.assessment.findFirst({
      // Оценки — только у дизайна; у остальных уровень вручную
      where: { designerId: id, status: 'published', designer: { profession: 'design' } },
      orderBy: { publishedAt: 'desc' },
      select: { effectiveGrade: true },
    }),
    Promise.all([fetchHrCompensation(target.email), loadDisplayRates(me)])
      .then(([c, rates]) => displayCompensationFor(c, target.email, rates))
      .catch((err) => {
        console.error('[compensation] HR unavailable:', err);
        return null;
      }),
  ]);

  const bonuses = target.bonuses.map((b) => ({
    id: b.id,
    amount: b.amount,
    paidAt: b.paidAt.toISOString(),
    note: b.note,
  }));
  // «Сегодня» — по Москве: сервер в UTC, и с 00:00 до 03:00 МСК
  // toISOString() дал бы вчерашнюю дату.
  const today = todayMoscowIso();

  const view = hr
    ? buildCompensation({
        hr: hr.hr,
        log: hr.log,
        bonuses,
        role: target.role,
        // Не из дизайна — уровень вручную и вилки своей профессии
        // (lib/salaryBands). У билда без грейдов («Коммуникации») грейда нет —
        // и вилки тоже, даже если осталась оценка из прошлого билда
        grade: !isDesign(target)
          ? target.manualGrade
          : isNonGradingBuild(target)
            ? null
            : lastAssessment?.effectiveGrade ?? null,
        profession: bandProfession(target),
        employmentType: target.employmentType,
        activeInGrades: target.active,
        today,
      })
    : { state: 'hr_unavailable' as const };

  const planned = {
    state: plannedRaiseState(
      {
        setAt: target.plannedRaiseSetAt?.toISOString() ?? null,
        baselineAt: target.plannedRaiseBaselineAt?.toISOString() ?? null,
      },
      hr?.log ?? [],
      hr?.hr?.hiredAt ?? null,
    ),
    setAt: target.plannedRaiseSetAt?.toISOString() ?? null,
    at: target.plannedRaiseAt?.toISOString() ?? null,
    salary: target.plannedRaiseSalary,
    note: target.plannedRaiseNote,
    setBy: target.plannedRaiseSetBy?.fullName ?? null,
  };

  return NextResponse.json({
    view,
    // Почасовщик в HR числится уволенным — это норма, а не сбой учёта:
    // блоку нужно знать, чтобы не советовать «оформить возвращение».
    hourly: isHourly(target),
    // Без HR «выполнен» определить нельзя — показываем статус как есть
    planned: hr ? planned : { ...planned, state: planned.setAt ? 'active' : 'none' },
    can: {
      editPlanned: canEditPlannedRaise(viewer, target),
      editBonuses: canEditBonuses(viewer, target),
    },
  });
}
