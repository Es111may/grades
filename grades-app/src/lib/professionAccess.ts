// Зритель профессий — только сервер (lib/profession — правила, здесь —
// запросы).
//
// Владелец — главный админ, вошедший сам: та же проверка, что у правки
// чужих админов (managesAdmins в lib/primaryAdmin): строка primary_admin,
// активный админ по БД, без «Войти как». Под имперсонацией (кто бы под кем
// ни вошёл) людей не из дизайна не видит никто.

import { cache } from 'react';
import { prisma } from './db';
import { managesAdmins } from './primaryAdmin';
import { DESIGN, type ProfessionViewer } from './profession';
import { uiCommentOwnerOnly, uiCommentVisibilityWhere, uiCommentVisible } from './uiCommentsShared';

type Me = { id: number; impersonatorId: number | null } | null;

/** Зритель для правил lib/profession. Ошибка БД — как «не владелец». */
export async function loadProfessionViewer(me: Me): Promise<NonNullable<ProfessionViewer>> {
  try {
    return { seesAllProfessions: await managesAdmins(me) };
  } catch (err) {
    console.error('[profession] primary admin check failed:', err);
    return { seesAllProfessions: false };
  }
}

/**
 * Владелец ли зритель — та же проверка, что seesAllProfessions (главный
 * админ по БД, вошедший сам). «Экономика» целиком — только ему (решение
 * владельца 07.12.2026): здесь — пункт меню, страница, /api/settings,
 * «Функционал»; комментарии на ней и правка настроек в «Действиях» берут
 * seesAllProfessions напрямую. Не админ по сессии и «Войти как» — сразу
 * нет, без запроса. Кэш на запрос (React cache, по объекту сессии из
 * getCurrentUser): меню в admin/layout и страница спрашивают базу один раз.
 */
export const loadIsOwner = cache(
  async (me: { id: number; role: string; impersonatorId: number | null } | null): Promise<boolean> => {
    if (!me || me.role !== 'admin' || me.impersonatorId !== null) return false;
    return (await loadProfessionViewer(me)).seesAllProfessions;
  },
);

/**
 * id людей не из дизайна — для фильтров, где человек виден не строкой
 * users, а ссылкой на него: «Действия», комментарии к интерфейсу. Владельцу
 * — пусто (видит всех). Людей не из дизайна немного, список целиком.
 */
export async function hiddenPersonIds(viewer: ProfessionViewer): Promise<number[]> {
  if (viewer?.seesAllProfessions) return [];
  const rows = await prisma.user.findMany({
    where: { profession: { not: DESIGN } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Правила комментариев к интерфейсу под зрителя (lib/uiCommentsShared). */
export type UiCommentAccess = {
  /** Виден ли тред (строка БД: путь и пометка «только владелец»). */
  visible: (row: { path: string; ownerOnly?: boolean | null }) => boolean;
  /** То же условием Prisma — до take. */
  where: Record<string, unknown>;
  /** Помечать ли новый тред на этом пути «только владелец». */
  ownerOnly: (path: string) => boolean;
};

/**
 * Комментарии к интерфейсу под зрителя: вкладки профессий, поп-апы людей не
 * из дизайна, «Экономика» и треды «только владелец» — только владельцу,
 * вошедшему сам.
 */
export async function uiCommentAccess(me: Me): Promise<UiCommentAccess> {
  const viewer = await loadProfessionViewer(me);
  const hidden = await hiddenPersonIds(viewer);
  return {
    visible: (row) => uiCommentVisible(row, viewer, hidden),
    where: uiCommentVisibilityWhere(viewer, hidden),
    ownerOnly: (path) => uiCommentOwnerOnly(path, viewer),
  };
}
