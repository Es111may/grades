// Слова выбранного года (0.88.0) для подписей блоков «Экономики». Текущий
// год идёт — «сейчас», «с 1 января», пересмотры в плане; закончившийся —
// «31 декабря», «за 2025 год», без плана. Чистые функции: и для клиента, и
// для тестов.

import { MONTH_GENITIVE } from '@/lib/economics';
import type { YearPeriod } from '@/lib/economicsYear';

/** «8 декабря» */
export function dayMonth(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTH_GENITIVE[Number(iso.slice(5, 7)) - 1]}`;
}

export type PeriodWords = {
  year: number;
  /**
   * Год ещё идёт: подписи «сейчас», плановые пересмотры имеют смысл. У
   * закончившегося года план — уже не план, его не показываем.
   */
  live: boolean;
  /** «8 декабря», «31 декабря». */
  endDay: string;
  /** Конец периода в подписях столбцов и строк: «Сейчас» / «31 декабря». */
  endLabel: string;
  /** Конец периода внутри фразы: «сейчас» / «31 декабря» («кто работал 1 января и …»). */
  endInText: string;
  /** Весь период внутри фразы: «с 1 января» / «за 2025 год». */
  span: string;
  /** То же с заглавной — в начале подписи. */
  Span: string;
};

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function periodWords(p: YearPeriod): PeriodWords {
  const live = !p.complete;
  const endDay = dayMonth(p.to);
  const span = live ? 'с 1 января' : `за ${p.year} год`;
  return {
    year: p.year,
    live,
    endDay,
    endLabel: live ? 'Сейчас' : endDay,
    endInText: live ? 'сейчас' : endDay,
    span,
    Span: cap(span),
  };
}

/** Месяц в шапке столбца: «янв», «мая», «дек» — родительный, без точки. */
const MONTH_HEAD = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/**
 * Подпись периода в шапке столбца «Год к году»: целый год — «2025»,
 * неполный — «2026, янв — 8 дек».
 */
export function periodColumnLabel(from: string, to: string): string {
  const year = from.slice(0, 4);
  if (from.slice(5) === '01-01' && to.slice(5) === '12-31') return year;
  return `${year}, ${MONTH_HEAD[Number(from.slice(5, 7)) - 1]} — ${Number(to.slice(8, 10))} ${MONTH_HEAD[Number(to.slice(5, 7)) - 1]}`;
}

/**
 * Подзаголовок «Итогов года»: период и база сравнения.
 *   • текущий — «1 января — 8 декабря · в сравнении с тем же периодом 2025»;
 *   • закончившийся — «Весь год · в сравнении с 2025 годом»;
 *   • без прошлого года (учёт с 2025) — «… · сравнивать не с чем: учёт ведётся с 2025 года».
 */
export function summarySubtitle(p: YearPeriod, trackSinceYear: number): string {
  const span = p.complete ? 'Весь год' : `1 января — ${dayMonth(p.to)}`;
  if (!p.prev) return `${span} · сравнивать не с чем: учёт ведётся с ${trackSinceYear} года`;
  const prevYear = p.prev.from.slice(0, 4);
  return p.complete
    ? `${span} · в сравнении с ${prevYear} годом`
    : `${span} · в сравнении с тем же периодом ${prevYear} года`;
}
