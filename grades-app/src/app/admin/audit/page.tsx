export const dynamic = 'force-dynamic';

import { redirect } from 'next/navigation';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/session';
import { canViewCompensation } from '@/lib/compPermissions';
import { auditVisibilityWhere } from '@/lib/auditVisibility';
import { DESIGN_ONLY } from '@/lib/profession';
import { hiddenPersonIds, loadProfessionViewer } from '@/lib/professionAccess';
import AuditView from './AuditView';

/**
 * /admin/audit — таблица событий аудит-лога.
 *
 * Доступ:
 *   - admin: видит все события, кроме записей о людях не из дизайна и
 *            правки настроек «Экономики» — их видит только владелец
 *            (lib/profession, lib/auditVisibility)
 *   - lead:  видит события, где он сам actor, ИЛИ target — его подопечный
 *            (target=user, leadId/stardizId === me.id); деньги (плановый
 *            пересмотр, премии) — только про тех, чьи деньги ему можно
 *            видеть (lib/auditVisibility), как и в /api/audit
 *
 * Чтобы не таскать большую таблицу руками, ограничиваем выдачу 200 свежими
 * событиями + дальнейший load-more на клиенте (через query-param `before`).
 * Этого хватает для подавляющего большинства сценариев.
 */
export default async function AdminAuditPage() {
  const me = await getCurrentUser();
  if (!me?.id) redirect('/auth/signin');
  if (me.role !== 'admin' && me.role !== 'lead') {
    redirect('/admin/users');
  }

  // Для лида — список id его подопечных, нужен в `where` для фильтра.
  const viewer = { id: me.id, role: me.role };
  let leadScopeUserIds: number[] = [];
  let compViewableIds: number[] = [];
  if (me.role === 'lead') {
    const reportees = await prisma.user.findMany({
      where: { OR: [{ leadId: me.id }, { stardizId: me.id }], ...DESIGN_ONLY },
      select: { id: true, leadId: true, profession: true },
    });
    leadScopeUserIds = reportees.map((u) => u.id);
    compViewableIds = reportees.filter((u) => canViewCompensation(viewer, u)).map((u) => u.id);
  }

  // Грузим actor'ов отдельным запросом — JSON для UI становится плоским.
  const PAGE_SIZE = 50;

  // Люди не из дизайна — только владельцу (lib/profession): у остальных, у
  // админов тоже, записей о них нет. Правка настроек «Экономики» — тоже
  // только владельцу (решение владельца 07.12.2026)
  const pv = await loadProfessionViewer(me);
  const hidden = await hiddenPersonIds(pv);
  const visibilityViewer = { ...viewer, seesAllProfessions: pv.seesAllProfessions };

  const where =
    me.role === 'admin'
      ? auditVisibilityWhere(visibilityViewer, [], hidden)
      : {
          AND: [
            {
              OR: [
                { actorId: me.id },
                ...(leadScopeUserIds.length > 0
                  ? [{ targetType: 'user', targetId: { in: leadScopeUserIds } }]
                  : []),
              ],
            },
            auditVisibilityWhere(visibilityViewer, compViewableIds, hidden),
          ],
        };

  const entries = await prisma.auditLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: PAGE_SIZE,
    include: {
      actor: { select: { id: true, fullName: true, role: true } },
    },
  });

  // Имена target'ов (только для targetType='user') — лучше отдельным
  // запросом, чем разбираться с полиморфным relation'ом.
  const userTargetIds = entries
    .filter((e) => e.targetType === 'user' && e.targetId)
    .map((e) => e.targetId!);
  const userTargets =
    userTargetIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: Array.from(new Set(userTargetIds)) } },
          select: { id: true, fullName: true },
        })
      : [];
  const userTargetMap = new Map(userTargets.map((u) => [u.id, u.fullName]));

  // Для admin — список actors для фильтра, чтобы UI знал кого предлагать.
  // Неактивные — только если в журнале что-то делали: ушедшие лиды из
  // реестра HR (Phase 23.6a) действий не совершали, в фильтре им не место.
  const actors = await prisma.user.findMany({
    where:
      me.role === 'admin'
        ? {
            role: { in: ['admin', 'lead', 'stardiz'] },
            OR: [{ active: true }, { auditEntries: { some: {} } }],
            ...DESIGN_ONLY,
          }
        : { id: me.id },
    select: { id: true, fullName: true, role: true },
    orderBy: { fullName: 'asc' },
  });

  const serialized = entries.map((e) => ({
    id: e.id,
    createdAt: e.createdAt.toISOString(),
    action: e.action,
    targetType: e.targetType,
    targetId: e.targetId,
    targetName:
      e.targetType === 'user' && e.targetId
        ? userTargetMap.get(e.targetId) ?? null
        : null,
    details: e.details,
    actor: {
      id: e.actor.id,
      fullName: e.actor.fullName,
      role: e.actor.role,
    },
  }));

  return (
    <AuditView
      initialEntries={serialized}
      actors={actors}
      pageSize={PAGE_SIZE}
    />
  );
}
