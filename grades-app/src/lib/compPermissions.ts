// Права на компенсации (Phase 23.4). Решения Pavel, 29.09.2026:
//   • админ видит всех;
//   • лид по своим людям видит ставку, % роста, историю и премии;
//   • стардиз и дизайнер о деньгах не видят ничего — даже своих.
// 0.85.0 (решения владельца 30.11.2026): люди не из дизайна (lib/profession)
// — только владелец, вошедший сам (seesAllProfessions). Другие админы и
// лиды их ставок не видят, лид по своим — только в дизайне.
// Применять на сервере: суммы не должны попадать ни в ответ API, ни в данные
// страницы для тех, кому их видеть нельзя.

import { canSeePerson, isDesign } from './profession';

type Me = { id: number; role: string; seesAllProfessions?: boolean } | null;
/**
 * profession — обязательный ключ: забытая в выборке профессия не должна
 * молча читаться как дизайн и открывать ставку любому админу.
 */
type Target = { id: number; leadId: number | null; profession: string | null | undefined };

/** Видеть ставку, вилку, историю, премии и плановый пересмотр. */
export function canViewCompensation(me: Me, target: Target): boolean {
  if (!me) return false;
  if (!isDesign(target)) return canSeePerson(me, target);
  if (me.role === 'admin') return true;
  return me.role === 'lead' && target.leadId === me.id;
}

/** Ставить, менять и снимать плановый пересмотр — те же, кто видит. */
export function canEditPlannedRaise(me: Me, target: Target): boolean {
  return canViewCompensation(me, target);
}

/**
 * Вносить и удалять премии — только админ. С человеком — ещё и видеть его
 * деньги (человек не из дизайна — только владельцу).
 */
export function canEditBonuses(me: Me, target?: Target): boolean {
  if (me?.role !== 'admin') return false;
  return target ? canViewCompensation(me, target) : true;
}
