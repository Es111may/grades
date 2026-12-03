// Строка User в ответе API — под того, кто спрашивает.
//
// Роуты /api/users отдают запись целиком (все колонки таблицы), поэтому
// чувствительное вырезаем явно, а не надеемся на select:
//   • хэш пароля — никому, клиенту он не нужен;
//   • дата увольнения — только админу и лиду, тип и причина — только админу
//     (lib/dismissal);
//   • плановый пересмотр з/п — тем, кому можно видеть деньги этого человека
//     (lib/compPermissions). Премии — отдельная таблица, в строку не входят;
//     база пересмотра (plannedRaiseBaselineAt) — служебная, считается по
//     данным HR как есть и клиенту не нужна — никому;
//   • аватар — ссылкой /api/avatar вместо data URL (lib/avatar): ответ
//     сливается в строку списка, и base64 не должен туда вернуться;
//   • перерывы в работе (0.87.0, lib/employmentBreaks), если запись пришла
//     с ними (employmentBreaks в include): длина для стажа (breakGap) —
//     всем, даты — только админу и лиду, как дата увольнения.
//
// Только для сервера: lib/avatar тянет node:crypto.

import { canViewCompensation } from './compPermissions';
import { canViewDismissalDate, canViewDismissalStatus } from './dismissal';
import { breaksForViewer, type BreakInput } from './employmentBreaks';
import { todayMoscowIso } from './dates';
import { avatarSrc } from './avatar';

// seesAllProfessions — владелец, вошедший сам (lib/profession): ему видны
// деньги людей не из дизайна. Строки таких людей другим не уходят вовсе —
// роуты отсекают их запросом (visibleUsersWhere) и 404.
type Viewer = { id: number; role: string; seesAllProfessions?: boolean } | null;

const PLANNED_RAISE_KEYS = [
  'plannedRaiseSetAt',
  'plannedRaiseAt',
  'plannedRaiseSalary',
  'plannedRaiseNote',
  'plannedRaiseSetById',
] as const;

export function userForViewer<
  T extends {
    id: number;
    leadId: number | null;
    profession: string | null | undefined;
    employmentBreaks?: BreakInput[];
  },
>(
  user: T,
  me: Viewer,
): Partial<T> {
  const out = { ...user } as Record<string, unknown>;
  // Перерывы — до вырезания даты увольнения: окно стажа у неактивного — до неё
  if (Array.isArray(out.employmentBreaks)) {
    const person = user as unknown as { hiredAt: Date | null; active: boolean; dismissedAt: Date | null };
    delete out.employmentBreaks;
    Object.assign(
      out,
      breaksForViewer(user.employmentBreaks as BreakInput[], person, me, todayMoscowIso()),
    );
  }
  delete out.passwordHash;
  delete out.plannedRaiseBaselineAt;
  if (!canViewDismissalDate(me)) delete out.dismissedAt;
  if (!canViewDismissalStatus(me)) {
    delete out.dismissalType;
    delete out.dismissalReason;
  }
  if (!canViewCompensation(me, user)) {
    for (const k of PLANNED_RAISE_KEYS) delete out[k];
  }
  if (typeof out.avatarUrl === 'string') {
    out.avatarUrl = avatarSrc({ id: user.id, avatarUrl: out.avatarUrl });
  }
  return out as Partial<T>;
}
