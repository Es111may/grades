// Перерывы в работе (0.87.0): человек уходил из компании и вернулся.
// Решения владельца, 03.12.2026:
//   • стаж — сумма периодов работы, перерыв не считается. Время
//     почасовщиком считается — это работа, а не перерыв; декрет тоже
//     считается (данных о нём в Грейдах нет);
//   • User.hiredAt — первый найм, перерывы — отдельные записи
//     (EmploymentBreak): «уход» — последний рабочий день перед перерывом,
//     как дата увольнения; «возвращение» — первый рабочий день после него;
//   • права — как у увольнения (lib/dismissal): стаж без перерывов видят
//     все, кто видит стаж; даты перерывов — админ и лид; ставит и правит
//     только админ. Применять на сервере: стардизу и дизайнеру даты не
//     уходят ни в данные страницы, ни в ответы API — только длина перерывов
//     в месяцах и днях (breakGap), из неё стаж и считается (lib/tenure);
//   • «Экономика» считает перерыв уходом и новым наймом (splitStint,
//     lib/economics); сверка состава — справкой «Вернулись — перерыв
//     отмечен» вместо «Проверьте вручную» (lib/hrRegistry).
// Даты — календарные дни YYYY-MM-DD: в БД — полночь UTC, как у
// input[type=date]. Чистые функции — для сервера, клиента и тестов.

import { formatDateShort } from './dates';
import { canViewDismissalDate } from './dismissal';
import { addGap, calendarDiff, formatMonthsShort, sumGaps, tenureMonths, type TenureGap } from './tenure';

/** Перерыв — дни YYYY-MM-DD: уход (последний рабочий день) и возвращение (первый). */
export type EmploymentBreak = { leftAt: string; returnedAt: string };

/** Перерыв как пришёл: из БД — Date, из формы и JSON — строка. */
export type BreakInput = { leftAt: string | Date | null; returnedAt: string | Date | null };

/** Больше перерывов у одного человека не принимаем — защита от мусорного запроса. */
export const MAX_BREAKS = 20;

const DATE_RE = /^\d{4}-\d{2}-\d{2}(T.*)?$/;

/**
 * Календарный день YYYY-MM-DD: строка YYYY-MM-DD — как есть (если такой
 * день бывает), момент — по UTC, как хранятся даты. null — не дата.
 */
export function breakDay(v: string | Date | null | undefined): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (!DATE_RE.test(v)) return null;
  const d = new Date(v.length === 10 ? `${v}T00:00:00Z` : v);
  if (Number.isNaN(d.getTime())) return null;
  const out = d.toISOString().slice(0, 10);
  // 30 февраля Date превращает во 2 марта — такой даты нет
  return v.length === 10 && out !== v ? null : out;
}

/** Полночь UTC дня — так дата перерыва пишется в БД. */
export function breakDate(d: string): Date {
  return new Date(`${d}T00:00:00.000Z`);
}

const byLeft = (a: EmploymentBreak, b: EmploymentBreak) =>
  a.leftAt < b.leftAt ? -1 : a.leftAt > b.leftAt ? 1 : a.returnedAt < b.returnedAt ? -1 : 1;

/**
 * Перерывы днями, по дате ухода. Нечитаемые и пустые (возвращение не позже
 * ухода) отбрасываются — для расчётов; проверку с ошибками делает checkBreaks.
 */
export function normalizeBreaks(list: readonly BreakInput[] | null | undefined): EmploymentBreak[] {
  const out: EmploymentBreak[] = [];
  for (const b of list ?? []) {
    const leftAt = breakDay(b.leftAt);
    const returnedAt = breakDay(b.returnedAt);
    if (leftAt && returnedAt && returnedAt > leftAt) out.push({ leftAt, returnedAt });
  }
  return out.sort(byLeft);
}

/** Пересекающиеся перерывы — одним (в расчётах дни не считаются дважды). */
function mergeBreaks(list: EmploymentBreak[]): EmploymentBreak[] {
  const out: EmploymentBreak[] = [];
  for (const b of list) {
    const last = out[out.length - 1];
    if (last && b.leftAt < last.returnedAt) {
      if (b.returnedAt > last.returnedAt) last.returnedAt = b.returnedAt;
    } else out.push({ ...b });
  }
  return out;
}

/**
 * Длина перерывов в окне стажа — с даты найма (null — без границы) до until
 * (сегодня или дата увольнения): полные месяцы и дни, по перерыву от ухода
 * до возвращения, сложенные (lib/tenure → calendarDiff, sumGaps). Ровно
 * столько стаж и теряет: стаж до увольнения тоже считается от даты до даты.
 * Выступающее за окно обрезается.
 */
export function breakGapWithin(
  breaks: readonly BreakInput[] | null | undefined,
  from: string | Date | null,
  until: string | Date,
): TenureGap {
  const lo = breakDay(from);
  const hi = breakDay(until);
  const parts: TenureGap[] = [];
  if (!hi) return sumGaps(parts);
  for (const b of mergeBreaks(normalizeBreaks(breaks))) {
    const s = lo && b.leftAt < lo ? lo : b.leftAt;
    const e = b.returnedAt > hi ? hi : b.returnedAt;
    if (e > s) parts.push(calendarDiff(s, e));
  }
  return sumGaps(parts);
}

/** Последнее возвращение — начало текущего периода работы; перерывов нет — null. */
export function lastReturnedAt(breaks: readonly BreakInput[] | null | undefined): string | null {
  const list = normalizeBreaks(breaks);
  return list.reduce<string | null>((m, b) => (!m || b.returnedAt > m ? b.returnedAt : m), null);
}

/** Тот же набор перерывов (по дням, без учёта порядка). */
export function sameBreaks(a: readonly BreakInput[], b: readonly BreakInput[]): boolean {
  return JSON.stringify(normalizeBreaks(a)) === JSON.stringify(normalizeBreaks(b));
}

/** Пары дат для «Действий»: [[уход, возвращение], …] — только даты. */
export function breakPairs(list: readonly BreakInput[]): string[][] {
  return normalizeBreaks(list).map((b) => [b.leftAt, b.returnedAt]);
}

// ── Проверка ─────────────────────────────────────────────────────────────

export type BreaksContext = {
  /** Дата найма после правки — первый найм. */
  hiredAt: string | Date | null;
  active: boolean;
  /** Дата увольнения после правки. */
  dismissedAt: string | Date | null;
  /** Сегодня по Москве, YYYY-MM-DD (todayMoscowIso). */
  today: string;
};

const span = (b: EmploymentBreak) => `${formatDateShort(b.leftAt)} — ${formatDateShort(b.returnedAt)}`;

/**
 * Перерывы человека целиком — одно правило для сервера (PATCH
 * /api/users/[id]) и модалки «Изменить». Уход раньше возвращения; уход не
 * раньше найма; возвращение уже наступило (по Москве); перерывы не
 * пересекаются; у неактивного возвращение не позже увольнения. Ошибки —
 * для админа и лида: даты им видны. Ответ — перерывы днями, по дате ухода.
 */
export function checkBreaks(
  input: readonly BreakInput[],
  ctx: BreaksContext,
): { breaks: EmploymentBreak[] } | { error: string } {
  if (input.length > MAX_BREAKS) return { error: `Перерывов слишком много — не больше ${MAX_BREAKS}` };
  const hired = breakDay(ctx.hiredAt);
  const dismissed = ctx.active ? null : breakDay(ctx.dismissedAt);
  const list: EmploymentBreak[] = [];
  for (const raw of input) {
    if (!raw.leftAt || !raw.returnedAt) return { error: 'У перерыва нужны обе даты — ухода и возвращения' };
    const leftAt = breakDay(raw.leftAt);
    const returnedAt = breakDay(raw.returnedAt);
    if (!leftAt || !returnedAt) return { error: 'Некорректная дата перерыва' };
    const b = { leftAt, returnedAt };
    if (returnedAt <= leftAt) return { error: `Перерыв ${span(b)}: возвращение должно быть позже ухода` };
    if (returnedAt > ctx.today) {
      return { error: `Перерыв ${span(b)}: возвращение ещё не наступило — перерыв отмечают, когда человек уже вышел` };
    }
    if (hired && leftAt < hired) return { error: `Перерыв ${span(b)}: уход раньше даты найма` };
    if (dismissed && returnedAt > dismissed) {
      return { error: `Перерыв ${span(b)}: возвращение позже даты увольнения` };
    }
    list.push(b);
  }
  list.sort(byLeft);
  for (let i = 1; i < list.length; i++) {
    if (list[i].leftAt < list[i - 1].returnedAt) {
      return { error: `Перерывы ${span(list[i - 1])} и ${span(list[i])} пересекаются` };
    }
  }
  return { breaks: list };
}

// ── Показ ────────────────────────────────────────────────────────────────

/**
 * Подсказка к стажу (админу и лиду): «перерыв 2 мес», «перерывы 1 г 3 мес»;
 * перерывов нет — null. Месяцы — по правилу стажа: длина перерывов
 * (breakGapWithin), отложенная от первого ухода. У одного перерыва — ровно
 * полные месяцы от ухода до возвращения.
 */
export function breakHint(breaks: readonly BreakInput[] | null | undefined): string | null {
  const list = mergeBreaks(normalizeBreaks(breaks));
  if (!list.length) return null;
  const gap = sumGaps(list.map((b) => calendarDiff(b.leftAt, b.returnedAt)));
  const start = breakDate(list[0].leftAt).toISOString();
  const months = tenureMonths(start, addGap(start, gap));
  return `${list.length === 1 ? 'перерыв' : 'перерывы'} ${formatMonthsShort(months)}`;
}

/** Строки хинта: «Не работал(а) 1 сент. 2025 — 25 нояб. 2025» — по перерыву на строку. */
export function breakLines(breaks: readonly BreakInput[] | null | undefined): string[] {
  return normalizeBreaks(breaks).map((b) => `Не работал(а) ${span(b)}`);
}

// ── Строка человека под зрителя ──────────────────────────────────────────

type DateLike = string | Date | null | undefined;

/**
 * Поля перерывов в строке человека — под зрителя (сервер): breakGap —
 * длина перерывов в окне стажа (от найма до увольнения у неактивного, иначе
 * до сегодня) — всем, кто видит стаж; employmentBreaks — сами даты — только
 * админу и лиду (canViewDismissalDate). Поля есть всегда, даже пустые:
 * ответ PATCH сливается в строку списка и должен затирать старые значения.
 */
export function breaksForViewer(
  breaks: readonly BreakInput[] | null | undefined,
  person: { hiredAt: DateLike; active: boolean; dismissedAt: DateLike },
  me: { role: string } | null,
  today: string,
): { breakGap: TenureGap; employmentBreaks?: EmploymentBreak[] } {
  const until = (!person.active && breakDay(person.dismissedAt ?? null)) || today;
  const breakGap = breakGapWithin(breaks, person.hiredAt ?? null, until);
  return canViewDismissalDate(me) ? { breakGap, employmentBreaks: normalizeBreaks(breaks) } : { breakGap };
}

// ── «Экономика» ──────────────────────────────────────────────────────────

/** Период работы: с какого дня по какой включительно; to = null — работает. */
export type BreakStint = { from: string; to: string | null };

/**
 * Период работы с перерывами — периоды без них («Экономика»): перерыв
 * закрывает период днём ухода и открывает новый днём возвращения, как
 * настоящие увольнение и найм. Границы — включительно (Stint, lib/economics).
 * Перерыв за концом периода не действует; перерыв, на который приходится
 * начало, переносит его на возвращение. Перерывов нет — период как есть.
 */
export function splitStint(
  from: string,
  to: string | null,
  breaks: readonly BreakInput[] | null | undefined,
): BreakStint[] {
  const list = mergeBreaks(normalizeBreaks(breaks));
  if (!list.length) return [{ from, to }];
  const out: BreakStint[] = [];
  let cur = from;
  for (const b of list) {
    if (to != null && b.leftAt >= to) break;
    if (b.returnedAt <= cur) continue;
    if (b.leftAt >= cur) out.push({ from: cur, to: b.leftAt });
    cur = b.returnedAt;
  }
  if (to == null || cur <= to) out.push({ from: cur, to });
  return out;
}
