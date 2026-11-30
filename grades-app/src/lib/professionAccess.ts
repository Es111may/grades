// Зритель профессий — только сервер (lib/profession — правила, здесь —
// запросы).
//
// Владелец — главный админ, вошедший сам: та же проверка, что у правки
// чужих админов (managesAdmins в lib/primaryAdmin): строка primary_admin,
// активный админ по БД, без «Войти как». Под имперсонацией (кто бы под кем
// ни вошёл) людей не из дизайна не видит никто.

import { prisma } from './db';
import { managesAdmins } from './primaryAdmin';
import { DESIGN, type ProfessionViewer } from './profession';
import { uiCommentPathVisible } from './uiCommentsShared';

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

/**
 * Фильтр тредов комментариев к интерфейсу под зрителя: вкладки профессий и
 * поп-апы людей не из дизайна — только владельцу (uiCommentPathVisible).
 */
export async function uiCommentPathFilter(me: Me): Promise<(path: string) => boolean> {
  const viewer = await loadProfessionViewer(me);
  if (viewer.seesAllProfessions) return () => true;
  const hidden = await hiddenPersonIds(viewer);
  return (path) => uiCommentPathVisible(path, viewer, hidden);
}
