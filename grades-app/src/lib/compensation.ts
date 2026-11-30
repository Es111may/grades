// Компенсация человека (Phase 23.4) — чистые функции без запросов к HR.
//
// На входе: запись сотрудника и журнал изменений ставки из HR-портала
// (`salary_changesalarylog`), премии из Грейдов, плановый пересмотр.
// На выходе: то, что показываем в поп-апе и истории.
//
// Правила, выведенные из сверки с таблицей Pavel (29.09.2026):
//   • суммы берём только из журнала изменений — в старых запросах HR они
//     пустые («0 → 0»);
//   • изменение в первую неделю после найма — это стартовая ставка, а не
//     повышение (HR оформляет её как «100 → 110» в день выхода);
//   • запись журнала с датой в будущем — «вступит в силу», в текущую ставку
//     не входит;
//   • если в HR человек уволен, а в Грейдах работает (вернулся, а HR не
//     обновили), старые цифры не показываем — это отдельное состояние;
//   • журнал HR бывает грязным: точные дубли строк (та же дата и те же
//     суммы) схлопываем, а строки «→ 0» ставкой не считаем — иначе в истории
//     «110 → 0 · −100%» и текущая ставка 0.

import { bandFor, bandState, type BandState } from './salaryBands';
import type { Profession } from './profession';

export type HrEmployee = {
  /** Ставка из карточки сотрудника, ₽. Запасной источник, если журнала нет. */
  salary: number;
  hiredAt: string | null;
  dismissedAt: string | null;
};
export type HrLogRow = { date: string; from: number; to: number };
export type BonusRow = { id: number; amount: number; paidAt: string; note: string | null };
export type PlannedRaiseInput = {
  setAt: string | null;
  /** База «что HR уже знал» (plannedRaiseBaseline); null — старый статус. */
  baselineAt?: string | null;
  at: string | null;
  salary: number | null;
  note: string | null;
};

export type CompEvent =
  | { kind: 'hire'; date: string; to: number }
  | {
      kind: 'raise' | 'decrease';
      date: string;
      from: number;
      to: number;
      delta: number;
      pct: number | null;
      future: boolean;
    }
  | { kind: 'bonus'; id: number; date: string; amount: number; note: string | null };

export type CompensationView =
  | { state: 'no_hr' }
  | { state: 'hr_dismissed'; dismissedAt: string }
  | {
      state: 'ok';
      current: number;
      hourly: boolean;
      band: { min: number; max: number; state: BandState; overBy: number } | null;
      since: { label: 'с начала года' | 'с найма'; from: number; pct: number | null; warn: boolean } | null;
      lastChange: { date: string; delta: number } | null;
      events: CompEvent[];
    };

/** Рост больше этого за период — предупреждение (правило из таблицы Pavel). */
export const GROWTH_WARN_PCT = 30;
/** Сколько дней после найма изменение ставки считается стартовой ставкой. */
const HIRE_WINDOW_DAYS = 7;

const day = (iso: string) => iso.slice(0, 10);
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(day(iso) + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

function isHireRow(r: HrLogRow, hiredAt: string | null): boolean {
  if (r.from <= 0) return true;
  if (!hiredAt) return false;
  const d = day(r.date);
  return d >= day(hiredAt) && d <= addDays(hiredAt, HIRE_WINDOW_DAYS);
}

/**
 * Журнал по возрастанию даты, без мусора:
 *   • «ставка не изменилась» (from === to);
 *   • «→ 0» и отрицательные — не ставка (обнуление при увольнении/ошибка
 *     ввода), ни в историю, ни в текущую ставку;
 *   • точные дубли — та же дата (по дню) и те же from/to: HR иногда пишет
 *     одно изменение дважды, в истории оно было бы двумя повышениями.
 */
function normalized(log: HrLogRow[]): HrLogRow[] {
  const seen = new Set<string>();
  const rows: HrLogRow[] = [];
  for (const r of log) {
    if (r.to === r.from || r.to <= 0) continue;
    const row = { ...r, date: day(r.date) };
    const key = `${row.date}|${row.from}|${row.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  return rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function buildCompensation(input: {
  hr: HrEmployee | null;
  log: HrLogRow[];
  bonuses: BonusRow[];
  role: string;
  /** Грейд дизайнера или ручной уровень человека не из дизайна. */
  grade: string | null;
  employmentType?: string | null;
  /** Профессия для вилки (lib/salaryBands); не передана — дизайн. */
  profession?: Profession | null;
  activeInGrades: boolean;
  today: string;
}): CompensationView {
  const { hr, bonuses, role, grade, employmentType, activeInGrades, profession } = input;
  const today = day(input.today);
  if (!hr) return { state: 'no_hr' };

  const dismissed = hr.dismissedAt && day(hr.dismissedAt) > '2000' ? day(hr.dismissedAt) : null;
  if (dismissed && dismissed <= today && activeInGrades) {
    return { state: 'hr_dismissed', dismissedAt: dismissed };
  }

  const log = normalized(input.log);
  const past = log.filter((r) => r.date <= today);
  const current = past.length ? past[past.length - 1].to : hr.salary;

  // Изменения — всё, кроме стартовой ставки
  const events: CompEvent[] = log.map((r) =>
    isHireRow(r, hr.hiredAt)
      ? { kind: 'hire', date: r.date, to: r.to }
      : {
          kind: r.to > r.from ? 'raise' : 'decrease',
          date: r.date,
          from: r.from,
          to: r.to,
          delta: r.to - r.from,
          pct: pctChange(r.from, r.to),
          future: r.date > today,
        },
  );
  for (const b of bonuses) {
    events.push({ kind: 'bonus', id: b.id, date: day(b.paidAt), amount: b.amount, note: b.note });
  }
  events.sort((a, b) => (a.date > b.date ? -1 : a.date < b.date ? 1 : 0));

  const lastPastChange = [...events]
    .filter((e): e is Extract<CompEvent, { kind: 'raise' | 'decrease' }> =>
      (e.kind === 'raise' || e.kind === 'decrease') && !e.future,
    )[0];

  // «С начала года» или «с найма», если человек пришёл в этом году
  const jan1 = `${today.slice(0, 4)}-01-01`;
  const hiredThisYear = !!hr.hiredAt && day(hr.hiredAt) > jan1;
  let base: number | null;
  if (hiredThisYear) {
    const first = past[0];
    base = first ? (isHireRow(first, hr.hiredAt) ? first.to : first.from) : current;
  } else {
    const before = past.filter((r) => r.date <= jan1);
    const after = past.filter((r) => r.date > jan1);
    base = before.length ? before[before.length - 1].to : after.length ? after[0].from : current;
  }
  const pct = base ? pctChange(base, current) : null;
  const since = base
    ? {
        label: hiredThisYear ? ('с найма' as const) : ('с начала года' as const),
        from: base,
        pct,
        warn: pct != null && pct > GROWTH_WARN_PCT,
      }
    : null;

  const b = bandFor({ role, grade, employmentType, profession });
  const band = b
    ? {
        min: b.min,
        max: b.max,
        state: bandState(current, b),
        overBy: Math.max(0, current - b.max),
      }
    : null;

  return {
    state: 'ok',
    current,
    hourly: employmentType === 'hourly',
    band,
    since,
    lastChange: lastPastChange ? { date: lastPastChange.date, delta: lastPastChange.delta } : null,
    events,
  };
}

export type PlannedRaiseState = 'none' | 'active' | 'done';

/**
 * Состояние планового пересмотра. «Выполнен» не хранится флагом: он
 * выводится из HR — появилось повышение (не стартовая ставка), которого
 * не было при постановке статуса. Так же устроена дата грейдирования
 * (lib/gradingPlan).
 *
 * У журнала HR нет даты внесения записи — только дата вступления в силу, и
 * HR часто вносит повышение позже «с 1-го». Поэтому «новое» считаем не от
 * даты постановки, а от базы (`baselineAt`) — даты последнего повышения,
 * которое HR уже знал, когда статус ставили (plannedRaiseBaseline):
 * выполнен, если есть повышение строго позже неё — даже задним числом.
 * Старые статусы без базы (и поставленные без HR) — по прежнему правилу:
 * повышение с датой не раньше постановки.
 */
export function plannedRaiseState(
  planned: Pick<PlannedRaiseInput, 'setAt' | 'baselineAt'>,
  log: HrLogRow[],
  hiredAt: string | null,
): PlannedRaiseState {
  if (!planned.setAt) return 'none';
  const raises = planRaises(log, hiredAt);
  if (typeof planned.baselineAt === 'string') {
    const known = day(planned.baselineAt);
    return raises.some((r) => r.date > known) ? 'done' : 'active';
  }
  const since = day(planned.setAt);
  return raises.some((r) => r.date >= since) ? 'done' : 'active';
}

/**
 * База, когда повышений в журнале нет: любое повышение будет новым. Нужна
 * именно дата, а не null, — null значит «базы нет» и прежнее правило по дате
 * постановки, а оно пропустило бы первое повышение, внесённое задним числом.
 */
export const NO_RAISES_BASELINE = '1970-01-01';

/**
 * База для нового статуса — дата последнего повышения в журнале HR (включая
 * будущее, уже внесённое «с 1-го»: оно закрыло прежний статус и не должно
 * сразу закрыть новый). Повышений нет — NO_RAISES_BASELINE. Считать только
 * по данным HR; если HR недоступен или человека там нет, базу не ставим
 * (null) — чем она окажется, неизвестно.
 */
export function plannedRaiseBaseline(log: HrLogRow[], hiredAt: string | null): string {
  const raises = planRaises(log, hiredAt);
  // Журнал отсортирован по возрастанию — последнее повышение в конце
  return raises.length ? raises[raises.length - 1].date : NO_RAISES_BASELINE;
}

/** Повышения, которые закрывают плановый пересмотр: без стартовой ставки. */
function planRaises(log: HrLogRow[], hiredAt: string | null): HrLogRow[] {
  return normalized(log).filter((r) => r.to > r.from && !isHireRow(r, hiredAt));
}

/**
 * PUT планового пересмотра: начать новый статус (новые отметка и база)
 * или уточнить текущий. Новый — если статуса нет, прежний уже выполнен
 * (со старой базой новый сразу выглядел бы выполненным) или клиент явно
 * начинает новый (fresh). state = null — HR недоступен и выполнен ли
 * прежний, неизвестно: без fresh уточняем текущий.
 */
export function shouldRestartPlan(state: PlannedRaiseState | null, fresh = false): boolean {
  return fresh || state === 'none' || state === 'done';
}

/** Изменение «было → стало» в процентах; null, если «было» нет (ставка с нуля). */
export function pctChange(from: number, to: number): number | null {
  return from > 0 ? ((to - from) / from) * 100 : null;
}

/**
 * «+27%», «−8%» — целые проценты. Меньше процента — с одним знаком
 * («+0,5%»), чтобы рост не превращался в «+0%».
 */
export function formatPct(p: number): string {
  const a = Math.abs(p);
  const r = a < 1 ? Math.round(a * 10) / 10 : Math.round(a);
  if (r === 0) return '0%';
  return `${p > 0 ? '+' : '−'}${String(r).replace('.', ',')}%`;
}

/**
 * История по годам — для подписей «2026», «2025». События уже отсортированы
 * по убыванию даты, поэтому год меняется только на границе групп.
 */
export function groupEventsByYear<T extends { date: string }>(
  events: T[],
): { year: string; events: T[] }[] {
  const groups: { year: string; events: T[] }[] = [];
  for (const e of events) {
    const year = e.date.slice(0, 4);
    const last = groups[groups.length - 1];
    if (last && last.year === year) last.events.push(e);
    else groups.push({ year, events: [e] });
  }
  return groups;
}

/** «130», «104,9» — тысячи рублей для подписи «тыс. ₽». */
export function formatThousands(rub: number): string {
  const t = rub / 1000;
  return Number.isInteger(t)
    ? t.toLocaleString('ru-RU')
    : t.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
}
