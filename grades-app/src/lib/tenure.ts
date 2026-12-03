// Стаж человека — общие правила «Команды»: лидерборд и список людей не из
// дизайна (колонка «Стаж»), поп-апы (строка «Дата найма · 1 г 10 мес»).
// Чистые функции, без React — для клиента, сервера и тестов.
//
// У неактивных стаж — до даты увольнения, если зрителю она известна; у
// остальных — до сегодня. Почасовщик работает — у него тоже до сегодня.
//
// С 0.87.0 стаж — без перерывов в работе (уходил и вернулся,
// lib/employmentBreaks). Сервер кладёт в строку человека их длину — месяцы
// и дни (breakGap), а не даты: даты перерывов видят не все. Стаж считается
// от даты найма, отложенной вперёд на эту длину.

const DAY_MS = 864e5;

/** Стаж в месяцах; нет даты найма — −1 (в сортировке такие внизу). */
export function tenureMonths(hiredAt: string | null, until: string | null = null, now: Date = new Date()): number {
  if (!hiredAt) return -1;
  const s = new Date(hiredAt);
  const n = until ? new Date(until) : now;
  let m = (n.getFullYear() - s.getFullYear()) * 12 + (n.getMonth() - s.getMonth());
  if (n.getDate() < s.getDate()) m--;
  return m;
}

/** Длина перерывов: полные месяцы и оставшиеся дни. */
export type TenureGap = { months: number; days: number };

const noGap = (g: TenureGap | null | undefined) => !g || (g.months <= 0 && g.days <= 0);

/**
 * Момент `iso` плюс gap: сначала месяцы (число то же, а если его в месяце
 * нет — последний день: 31 января + 1 мес = 28 февраля), потом дни. По UTC
 * — так хранятся даты; время суток сохраняется.
 */
export function addGap(iso: string, gap: TenureGap): string {
  const d = new Date(iso);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + gap.months;
  const day = d.getUTCDate();
  const timeOfDay = d.getTime() - Date.UTC(y, d.getUTCMonth(), day);
  // День 0 следующего месяца — последний день нужного
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last)) + timeOfDay + gap.days * DAY_MS).toISOString();
}

/**
 * Календарная разница a → b (YYYY-MM-DD или ISO, по UTC): полные месяцы по
 * правилу стажа (месяц прошёл, когда наступило то же число) и оставшиеся
 * дни. b не позже a — нули.
 */
export function calendarDiff(a: string, b: string): TenureGap {
  const s = new Date(a);
  const e = new Date(b);
  if (!(e.getTime() > s.getTime())) return { months: 0, days: 0 };
  let months = (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + (e.getUTCMonth() - s.getUTCMonth());
  if (e.getUTCDate() < s.getUTCDate()) months--;
  const anchor = new Date(addGap(s.toISOString(), { months, days: 0 }));
  return { months, days: Math.round((e.getTime() - anchor.getTime()) / DAY_MS) };
}

/** Сумма длин перерывов: месяцы к месяцам, дни к дням. */
export function sumGaps(gaps: readonly TenureGap[]): TenureGap {
  return gaps.reduce((s, g) => ({ months: s.months + g.months, days: s.days + g.days }), { months: 0, days: 0 });
}

/**
 * Стаж без перерывов, месяцы: дата найма откладывается вперёд на длину
 * перерывов (addGap) — они из стажа выпадают, а правило месяцев то же, что
 * у tenureMonths. Длина — в календарных месяцах и днях, а не в сутках: полгода
 * работы, полгода перерыва и снова полгода — ровно год. Без перерывов — ровно
 * tenureMonths. Перерывы съели всё окно (противоречивые данные) — 0.
 */
export function netTenureMonths(
  hiredAt: string | null,
  until: string | null = null,
  gap: TenureGap | null = null,
  now: Date = new Date(),
): number {
  if (!hiredAt) return -1;
  if (noGap(gap)) return tenureMonths(hiredAt, until, now);
  return Math.max(0, tenureMonths(addGap(hiredAt, gap!), until, now));
}

/** До какой даты считать стаж: у неактивного — до увольнения, если она известна зрителю. */
export function tenureUntil(u: { active: boolean; dismissedAt?: string | null }): string | null {
  return !u.active && u.dismissedAt ? u.dismissedAt : null;
}

/** Строка человека для стажа: найм, активность, увольнение (если видно) и дни перерывов. */
export type TenurePerson = {
  hiredAt: string | null;
  active: boolean;
  dismissedAt?: string | null;
  /** Перерывы в работе в окне стажа — месяцы и дни (lib/employmentBreaks); нет — без вычета. */
  breakGap?: TenureGap | null;
};

/** Стаж человека в месяцах — колонка «Стаж» и сортировка по ней. */
export function personTenureMonths(u: TenurePerson, now: Date = new Date()): number {
  return netTenureMonths(u.hiredAt, tenureUntil(u), u.breakGap ?? null, now);
}

function yearWord(n: number): string {
  const last = n % 10;
  const lastTwo = n % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return 'лет';
  if (last === 1) return 'год';
  if (last >= 2 && last <= 4) return 'года';
  return 'лет';
}

/** Колонка «Стаж»: «2 года 3 мес.», «<1 мес.», «—». */
export function formatTenure(months: number): string {
  if (months < 0) return '—';
  if (months < 1) return '<1 мес.';
  const years = Math.floor(months / 12);
  const m = months % 12;
  if (years === 0) return `${m} мес.`;
  if (m === 0) return `${years} ${yearWord(years)}`;
  return `${years} ${yearWord(years)} ${m} мес.`;
}

/** Коротко для поп-апа: «1 г 10 мес», «2 г», «<1 мес». */
export function formatMonthsShort(m: number): string {
  if (m < 1) return '<1 мес';
  const y = Math.floor(m / 12);
  const mm = m % 12;
  if (y === 0) return `${mm} мес`;
  return mm === 0 ? `${y} г` : `${y} г ${mm} мес`;
}

/** Строка поп-апа: «1 г 10 мес», «<1 мес»; нет даты найма — null. */
export function formatTenureShort(hiredAt: string | null, until: string | null = null, now: Date = new Date()): string | null {
  if (!hiredAt) return null;
  return formatMonthsShort(tenureMonths(hiredAt, until, now));
}

/** Строка поп-апа для человека — без перерывов; нет даты найма — null. */
export function personTenureShort(u: TenurePerson, now: Date = new Date()): string | null {
  if (!u.hiredAt) return null;
  return formatMonthsShort(personTenureMonths(u, now));
}
