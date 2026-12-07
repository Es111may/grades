// «Экономика» по годам (редизайн): переключатель года, «Итоги года», «Год к
// году» и «Зарплаты по 9-box» — чистые функции поверх lib/economics.
//
// Период года — с 1 января по 31 декабря, у текущего — по сегодня. Сравнение —
// с тем же периодом год назад (29.02 → 28.02). Год, начатый раньше
// TRACK_SINCE, не сравниваем: ушедших до него в наборе нет.
//
// Цифры — теми же функциями, что и блоки страницы, чтобы они сходились:
//   • месячные точки — monthlySeries (последний день месяца, у последнего —
//     конец периода), как «Динамика по месяцам»;
//   • наймы, уходы и инициатор ухода — churn() на окне [from; to], как «Найм
//     и уходы»;
//   • начало периода — вечер накануне from, как в bridge() (startSnapshot):
//     перешедшие из прошлого периода, со ставкой на 31 декабря. Повышение с
//     датой 1 января — повышение этого года; нанятый 1 января — найм;
//   • медиана у тех же людей — cohortMedianChange (та же база);
//   • почасовщики — в ФОТ, численности и повышениях (как в bridge), но не в
//     медианах и процентах повышения.
// Своё — только «Повышения» (решение планировщика): вопрос владельца —
// «сколько повышений выдали и насколько», поэтому пошагово, а не как bridge.
// Повышение — шаг журнала внутри [from; to]: новая ставка выше прежней
// (ставки накануне шага; у шага 1 января — на 31 декабря), прежняя > 0,
// человек работал в дату шага, шаг найма или возвращения — не повышение.
// Повышение после испытательного у нанятого в этом году и повышение
// ушедшего — тоже повышения; в «Куда ушли деньги» они часть найма и ухода,
// поэтому сумма там меньше.
//
// «Итоги года» — по правилам, без рублей: только проценты, п.п. и
// численность. Рубли в готовой строке не спрятать глазом («Скрыть зарплаты»)
// и не умножить на «Для компании», а проценты от режима сумм не зависят.

import {
  addDays,
  churn,
  cohortMedianChange,
  fmtPp,
  fmtShare,
  fmtSignedPct,
  isActiveAt,
  LEVEL_LABEL,
  LEVEL_ORDER,
  median,
  MONTH_GENITIVE,
  monthlySeries,
  nf,
  pctDelta,
  PEOPLE_FORMS,
  periodBase,
  plural,
  salaryAt,
  sameStintAt,
  snapshot,
  startSnapshot,
  TRACK_SINCE,
  YOY_MIN_COUNT,
  type EconDept,
  type EconLevel,
  type EconomicsDataset,
  type EconPerson,
  type Snapshot,
} from './economics';

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const yearOf = (iso: string) => Number(iso.slice(0, 4));
/**
 * До десятых — как показывают nf, fmtSignedPct и fmtPp (половина — от нуля,
 * как у Intl): порог сравниваем с тем, что видно.
 */
const r1 = (v: number) => (Math.sign(v) * Math.round(Math.abs(v) * 10)) / 10;
/** Разница процентов в п.п. — из показанных (до десятых) значений: «10,3% → 10,8%» — +0,5, а не +0,6. */
const ppDiff = (a: number, b: number) => r1(r1(a) - r1(b));

// ═══════════════════════════ Год ═══════════════════════════

export type YearPeriod = {
  year: number;
  /** 1 января года. */
  from: string;
  /** 31 декабря; у текущего года — сегодня. */
  to: string;
  /** Год закончился: сегодня 31 декабря или позже. */
  complete: boolean;
  /** Тот же период год назад (29.02 → 28.02); null — он раньше TRACK_SINCE. */
  prev: { from: string; to: string } | null;
};

/** Годы переключателя по возрастанию: с года TRACK_SINCE по текущий. */
export function yearOptions(today: string): number[] {
  const first = yearOf(TRACK_SINCE);
  const last = Math.max(first, yearOf(today));
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** Тот же день год назад; 29 февраля — 28-е (как econWindow). */
export function sameDayYearAgo(iso: string): string {
  const md = iso.slice(5, 10);
  return `${yearOf(iso) - 1}-${md === '02-29' ? '02-28' : md}`;
}

export function yearPeriod(year: number, today: string): YearPeriod {
  const t = today.slice(0, 10);
  const from = `${year}-01-01`;
  const end = `${year}-12-31`;
  // Будущий год — пустой период из одного дня, а не «to раньше from»
  const to = t >= end ? end : t < from ? from : t;
  const prevFrom = `${year - 1}-01-01`;
  return {
    year,
    from,
    to,
    complete: t >= end,
    prev: prevFrom < TRACK_SINCE ? null : { from: prevFrom, to: sameDayYearAgo(to) },
  };
}

// ═══════════════════════ Показатели периода ═══════════════════════

type PeriodSnapshot = {
  count: number;
  fot: number;
  median: number | null;
  /** В медиане: без почасовщиков и нулевых ставок. */
  paidCount: number;
};

export type PeriodMetrics = {
  from: string;
  to: string;
  /** Месячных точек в периоде. */
  months: number;
  /**
   * Начало периода — startSnapshot(from), как начало в bridge(): перешедшие
   * из прошлого периода, по ставкам накануне from. Нанятых в from нет — они
   * в hires.
   */
  start: PeriodSnapshot;
  /** snapshot(to): работают в последний день, и уходящие в этот день тоже. */
  end: PeriodSnapshot;
  /** Среднее численности по месячным точкам. */
  avgHead: number;
  /** Среднемесячный ФОТ. */
  avgFot: number;
  /** ФОТ за период — сумма месячных точек. */
  sumFot: number;
  /** avgFot / avgHead. */
  fotPerHead: number | null;
  /** Начала периодов работы внутри [from; to] (вернувшийся после перерыва — тоже). */
  hires: number;
  /** Окончания периодов работы внутри [from; to] (уход на перерыв — тоже). */
  exits: number;
  exitsBy: { employee: number; company: number; unknown: number };
  /** exits / avgHead · 100; за неполный год — без пересчёта на год. */
  turnover: number | null;
  /** Повышений — шагов журнала внутри [from; to] (см. шапку файла). */
  raises: number;
  /** Различных людей хотя бы с одним повышением, включая нанятых в периоде и ушедших. */
  raisedPeople: number;
  /** Размер повышения по шагам: новая ставка к прежней, % — без почасовщиков. */
  raiseMedianPct: number | null;
  raiseMeanPct: number | null;
  /** По скольким шагам raiseMedianPct и raiseMeanPct. */
  raisePctN: number;
  /** Сумма повышений в месяц: Σ (новая − прежняя) по шагам, ₽/мес. */
  raiseSum: number;
  /** Перешли в период из прошлого и работали до конца без перерыва. */
  stayed: number;
  /** Из них хотя бы с одним повышением в периоде. */
  stayedRaised: number;
  /** cohortMedianChange(from, to). */
  samePeopleMedianPct: number | null;
  samePeopleN: number;
  /** Сумма ФОТ компании по месяцам периода, где он есть (как в ряду — с подстановкой прошлого месяца). */
  companyFot: number | null;
  /** sumFot по тем же месяцам / companyFot · 100. */
  companySharePct: number | null;
  /** Месяцев с ФОТ компании. */
  companyMonths: number;
  /** Доля в первом и последнем месяце с данными о компании. */
  shareFirst: { month: string; pct: number } | null;
  shareLast: { month: string; pct: number } | null;
};

const snap = (s: Snapshot): PeriodSnapshot => ({ count: s.count, fot: s.fot, median: s.median, paidCount: s.paidCount });

export type RaiseStep = { date: string; from: number; to: number };

/**
 * Повышения человека в [from; to]: шаг журнала, где новая ставка выше
 * действовавшей накануне (у шага 1 января — на 31 декабря) и прежняя > 0;
 * человек работал в дату шага; шаг найма или возвращения — стартовая
 * ставка, не повышение.
 */
export function raiseStepsOf(p: EconPerson, from: string, to: string): RaiseStep[] {
  const dates = Array.from(new Set(p.steps.map((s) => s.date).filter((d) => d >= from && d <= to))).sort();
  const out: RaiseStep[] = [];
  for (const d of dates) {
    if (!isActiveAt(p, d) || p.stints.some((s) => s.from === d)) continue;
    const before = salaryAt(p, addDays(d, -1));
    const after = salaryAt(p, d);
    if (before > 0 && after > before) out.push({ date: d, from: before, to: after });
  }
  return out;
}

export function periodMetrics(
  people: EconPerson[],
  ds: Pick<EconomicsDataset, 'company' | 'reasons'>,
  from: string,
  to: string,
): PeriodMetrics {
  // Те же точки, что у «Динамики по месяцам», — только месяцы периода
  const series = monthlySeries(people, ds.company, to, from);
  const months = series.length;
  const avgHead = months ? sum(series.map((m) => m.count)) / months : 0;
  const sumFot = sum(series.map((m) => m.fot));
  const avgFot = months ? sumFot / months : 0;

  // Наймы, уходы и инициатор — ровно как «Найм и уходы»: churn() на окне
  // [from; to] (yearAgo — накануне from: окно у churn открыто слева)
  const c = churn(people, ds.reasons, { today: to, jan1: from, yearAgo: addDays(from, -1), yearEnd: to }, series);

  // Повышения — пошагово (шапка файла); «проработавшие весь период» — как
  // в bridge: тот же период работы накануне from и в to
  const base = periodBase(from);
  let stayed = 0;
  let stayedRaised = 0;
  let raises = 0;
  let raisedPeople = 0;
  let raiseSum = 0;
  const pcts: number[] = [];
  for (const p of people) {
    const steps = raiseStepsOf(p, from, to);
    const whole = sameStintAt(p, base, to);
    if (whole) stayed++;
    if (!steps.length) continue;
    if (whole) stayedRaised++;
    raisedPeople++;
    raises += steps.length;
    for (const x of steps) {
      raiseSum += x.to - x.from;
      if (!p.hourly) pcts.push(((x.to - x.from) / x.from) * 100);
    }
  }
  const cohort = cohortMedianChange(people, from, to);

  const withCompany = series.filter((m) => m.companyFot != null);
  const companyFot = withCompany.length ? sum(withCompany.map((m) => m.companyFot!)) : null;
  const shares = series.filter((m) => m.share != null);
  const shareOf = (m: (typeof series)[number] | undefined) => (m ? { month: m.key, pct: m.share! } : null);

  return {
    from,
    to,
    months,
    start: snap(startSnapshot(people, from)),
    end: snap(snapshot(people, to)),
    avgHead,
    avgFot,
    sumFot,
    fotPerHead: avgHead > 0 ? avgFot / avgHead : null,
    hires: c.hires,
    exits: c.exits,
    exitsBy: { employee: c.byEmployee, company: c.byCompany, unknown: c.unknown },
    turnover: avgHead > 0 ? (c.exits / avgHead) * 100 : null,
    raises,
    raisedPeople,
    raiseMedianPct: median(pcts),
    raiseMeanPct: pcts.length ? sum(pcts) / pcts.length : null,
    raisePctN: pcts.length,
    raiseSum,
    stayed,
    stayedRaised,
    samePeopleMedianPct: cohort.pct,
    samePeopleN: cohort.n,
    companyFot,
    companySharePct: companyFot ? (sum(withCompany.map((m) => m.fot)) / companyFot) * 100 : null,
    companyMonths: withCompany.length,
    shareFirst: shareOf(shares[0]),
    shareLast: shareOf(shares[shares.length - 1]),
  };
}

// ═══════════════════════ Год к году ═══════════════════════

/** Изменение меньше — «на уровне прошлого года»: относительное, %. */
export const FLAT_PCT = 3;
/** То же для долей и процентов, п.п. */
export const FLAT_PP = 1;

export type YoyUnit = 'money' | 'people' | 'count' | 'pct' | 'pp';

/**
 * Как показано изменение: суммы — относительное, %; люди и счётчики —
 * разницей со знаком («+4», у средней численности — до десятых); доли и
 * проценты — в п.п.
 */
export type YoyDeltaKind = 'pct' | 'pp' | 'abs';

const deltaKindOf = (u: YoyUnit): YoyDeltaKind => (u === 'money' ? 'pct' : u === 'people' || u === 'count' ? 'abs' : 'pp');

export type YoyRow = {
  key: string;
  group: 'team' | 'money' | 'raises' | 'share';
  label: string;
  /** Как считается — для тултипа. */
  hint?: string;
  unit: YoyUnit;
  /** В чём delta — см. YoyDeltaKind. */
  deltaKind: YoyDeltaKind;
  cur: number | null;
  prev: number | null;
  /**
   * pp — в п.п., abs — разница; обе из значений, округлённых до десятых (как
   * их покажут). pct — относительное изменение, %; без базы (годом раньше 0) — null.
   */
  delta: number | null;
  /** Только где направление однозначно: уходов и текучести больше — bad. */
  tone: 'good' | 'bad' | 'neutral';
  /** Выборка медианы: при n меньше YOY_MIN_COUNT изменения нет (как showYoY). */
  n?: { cur: number; prev: number | null };
  /** Подстрока: у «Ушли» — «По своей инициативе». */
  sub?: { label: string; cur: number | null; prev: number | null };
};

type RowSpec = {
  key: string;
  group: YoyRow['group'];
  label: string;
  hint: string;
  unit: YoyUnit;
  value: (m: PeriodMetrics) => number | null;
  /** Меньше — лучше (уходы, текучесть): у остальных тон нейтральный. */
  lowerIsBetter?: boolean;
  /** Размер выборки медианы. */
  n?: (m: PeriodMetrics) => number;
  sub?: { label: string; value: (m: PeriodMetrics) => number };
};

const ROWS: RowSpec[] = [
  {
    key: 'headEnd',
    group: 'team',
    label: 'Человек на конец периода',
    hint: 'Работают в последний день периода, включая почасовщиков',
    unit: 'people',
    value: (m) => m.end.count,
  },
  {
    key: 'avgHead',
    group: 'team',
    label: 'Средняя численность',
    hint: 'Среднее по месячным точкам: последний день месяца, у последнего — конец периода. Как в «Динамике по месяцам»',
    unit: 'people',
    value: (m) => m.avgHead,
  },
  {
    key: 'hires',
    group: 'team',
    label: 'Наняли',
    hint: 'Наймы внутри периода. Вернувшийся после перерыва — тоже найм',
    unit: 'count',
    value: (m) => m.hires,
  },
  {
    key: 'exits',
    group: 'team',
    label: 'Ушли',
    hint: 'Последние рабочие дни внутри периода; уход на перерыв — тоже уход. Инициатор — по причине из HR, иначе по типу увольнения из Грейдов',
    unit: 'count',
    value: (m) => m.exits,
    lowerIsBetter: true,
    sub: { label: 'По своей инициативе', value: (m) => m.exitsBy.employee },
  },
  {
    key: 'turnover',
    group: 'team',
    label: 'Текучесть',
    hint: 'Ушедшие к средней численности за период. За неполный год — без пересчёта на год',
    unit: 'pct',
    value: (m) => m.turnover,
    lowerIsBetter: true,
  },
  {
    key: 'avgFot',
    group: 'money',
    label: 'Среднемесячный ФОТ',
    hint: 'Среднее ФОТ по месячным точкам периода; почасовщики входят',
    unit: 'money',
    value: (m) => m.avgFot,
  },
  {
    key: 'sumFot',
    group: 'money',
    label: 'ФОТ за период',
    hint: 'Сумма ФОТ месячных точек: каждый месяц — по ставкам на его последний день',
    unit: 'money',
    value: (m) => m.sumFot,
  },
  {
    key: 'fotPerHead',
    group: 'money',
    label: 'ФОТ на человека в месяц',
    hint: 'Среднемесячный ФОТ, делённый на среднюю численность',
    unit: 'money',
    value: (m) => m.fotPerHead,
  },
  {
    key: 'medianEnd',
    group: 'money',
    label: 'Медианная ставка на конец периода',
    hint: `Без почасовщиков и нулевых ставок. Изменение — когда в обоих годах не меньше ${YOY_MIN_COUNT} человек`,
    unit: 'money',
    value: (m) => m.end.median,
    n: (m) => m.end.count,
  },
  {
    key: 'samePeople',
    group: 'money',
    label: 'Медиана у тех же людей',
    hint: 'Как изменилась медиана ставок с начала по конец периода у тех, кто работал весь период без перерыва. Наймы и уходы её не двигают',
    unit: 'pct',
    value: (m) => m.samePeopleMedianPct,
    n: (m) => m.samePeopleN,
  },
  {
    key: 'raises',
    group: 'raises',
    label: 'Повышений',
    hint: 'Шаги журнала ставок внутри периода, где новая ставка выше прежней, — у работавших в дату шага, включая нанятых в этом году (повышение после испытательного) и уже ушедших. Повышение с 1 января — этого года. Стартовая ставка найма и возвращения — не повышение',
    unit: 'count',
    value: (m) => m.raises,
  },
  {
    key: 'raisedPeople',
    group: 'raises',
    label: 'Повышено человек',
    hint: 'Сколько разных людей получили хотя бы одно повышение за период; у человека их может быть несколько',
    unit: 'people',
    value: (m) => m.raisedPeople,
  },
  {
    key: 'raiseMedian',
    group: 'raises',
    label: 'Медианный размер повышения',
    hint: 'Медиана по повышениям: новая ставка к прежней, %; без почасовщиков',
    unit: 'pct',
    value: (m) => m.raiseMedianPct,
    n: (m) => m.raisePctN,
  },
  {
    key: 'raiseSum',
    group: 'raises',
    label: 'Сумма повышений в месяц',
    hint: 'Σ (новая ставка − прежняя) по всем повышениям периода. В «Куда ушли деньги» повышения нанятых в этом году — часть найма, ушедших — часть ухода, поэтому там сумма меньше',
    unit: 'money',
    value: (m) => m.raiseSum,
  },
  {
    key: 'share',
    group: 'share',
    label: 'Доля в ФОТ компании',
    hint: 'ФОТ команды к ФОТ компании по месяцам периода, где есть данные HR',
    unit: 'pct',
    value: (m) => m.companySharePct,
  },
];

type Dir = 'up' | 'down' | 'flat';

/** Направление по видимому (до десятых) значению; меньше порога — «на уровне». */
function dirOf(v: number | null, flat: number): Dir | null {
  if (v == null) return null;
  const r = r1(v);
  return Math.abs(r) < flat ? 'flat' : r > 0 ? 'up' : 'down';
}

export function yoyRows(cur: PeriodMetrics, prev: PeriodMetrics | null): YoyRow[] {
  return ROWS.map((r) => {
    const c = r.value(cur);
    const p = prev ? r.value(prev) : null;
    // Медиана на маленькой выборке шумит — изменение не считаем (как showYoY)
    const nCur = r.n?.(cur);
    const nPrev = r.n && prev ? r.n(prev) : null;
    const enough = !r.n || (nCur! >= YOY_MIN_COUNT && nPrev != null && nPrev >= YOY_MIN_COUNT);
    const kind = deltaKindOf(r.unit);
    let delta: number | null = null;
    if (enough && c != null && p != null) delta = kind === 'pct' ? pctDelta(p, c) : ppDiff(c, p);
    let tone: YoyRow['tone'] = 'neutral';
    if (r.lowerIsBetter && delta != null) {
      // Направление у счётчиков — по относительному изменению (порог FLAT_PCT), с нуля — рост
      const d =
        kind === 'pp'
          ? dirOf(delta, FLAT_PP)
          : kind === 'abs'
            ? p === 0
              ? c! > 0 ? 'up' : 'flat'
              : dirOf(pctDelta(p, c), FLAT_PCT)
            : dirOf(delta, FLAT_PCT);
      tone = d === 'up' ? 'bad' : d === 'down' ? 'good' : 'neutral';
    }
    const row: YoyRow = {
      key: r.key,
      group: r.group,
      label: r.label,
      hint: r.hint,
      unit: r.unit,
      deltaKind: kind,
      cur: c,
      prev: p,
      delta,
      tone,
    };
    if (r.n) row.n = { cur: nCur!, prev: nPrev };
    if (r.sub) row.sub = { label: r.sub.label, cur: r.sub.value(cur), prev: prev ? r.sub.value(prev) : null };
    return row;
  });
}

// ═══════════════════════ 9-box ═══════════════════════

export type Level3 = 'low' | 'mid' | 'high';

export type NineBoxPerson = {
  key: string;
  name: string;
  avatarUrl: string | null;
  level: EconLevel | null;
  levelLabel: string;
  salary: number;
  dept: EconDept | null;
};

export type NineBoxCell = {
  potential: Level3;
  performance: Level3;
  /** Название клетки — как в сетке 9-Box на «Команде» (MatrixView). */
  title: string;
  /** Все люди клетки, и без ставки. */
  count: number;
  /** Со ставкой: по ним median, mean, min, max. */
  paidCount: number;
  median: number | null;
  mean: number | null;
  min: number | null;
  max: number | null;
  /** «Мидл» или «≈ Мидл+» (неразрывный пробел); null — ни у кого нет грейда. */
  avgLevelLabel: string | null;
  people: NineBoxPerson[];
};

export type NineBoxSalary = {
  at: string;
  /** Всегда 9: потенциал high → low, производительность low → high — как сетка 9-Box. */
  cells: NineBoxCell[];
  placed: number;
  unplaced: number;
  unplacedPeople: NineBoxPerson[];
};

/**
 * Названия клеток (потенциал_производительность) — синхронно с CELLS в
 * admin/users/MatrixView и NINE_BOX_TITLE в lib/teamMetrics (тот тянет
 * Prisma, сюда его не импортируем).
 */
export const NINE_BOX_TITLES: Record<`${Level3}_${Level3}`, string> = {
  high_low: 'Проблемные гении',
  high_mid: 'Высокий потенциал',
  high_high: 'Звёзды',
  mid_low: 'Зона особого внимания',
  mid_mid: 'Основа команды',
  mid_high: 'Высокая производительность',
  low_low: 'Ошибка подбора',
  low_mid: 'Зона особого внимания',
  low_high: 'Рабочие лошадки',
};

const DOWN_UP: Level3[] = ['low', 'mid', 'high'];
const isLevel3 = (v: unknown): v is Level3 => v === 'low' || v === 'mid' || v === 'high';

/** Email для ключа размещений — как EconPerson.email. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Средний уровень: среднее порядковых номеров по LEVEL_ORDER у тех, у кого
 * уровень есть, округлённое до ближайшего. Стардиз — ступень над синьором
 * (так он стоит в LEVEL_ORDER и в таблице уровней). Уровни разные — «≈».
 */
export function avgLevelLabel(levels: Array<EconLevel | null>): string | null {
  const idx = levels.filter((l): l is EconLevel => l != null).map((l) => LEVEL_ORDER.indexOf(l));
  if (!idx.length) return null;
  const label = LEVEL_LABEL[LEVEL_ORDER[Math.round(sum(idx) / idx.length)]];
  // «≈ Синьор» — через неразрывный пробел
  return idx.every((i) => i === idx[0]) ? label : `≈\u00A0${label}`;
}

const bySalary = (a: NineBoxPerson, b: NineBoxPerson) => b.salary - a.salary || a.name.localeCompare(b.name, 'ru');
const byName = (a: NineBoxPerson, b: NineBoxPerson) => a.name.localeCompare(b.name, 'ru');

/**
 * Ставки по клеткам 9-Box на дату. Кто считается — контур талантов
 * (EconPerson.talent: дизайнер или стардиз, не почасовщик, не билд без
 * грейдов), работающий на дату. Размещение — по email из Грейдов. Без ставки
 * (0) — в клетке и в count, но не в медиане, среднем и размахе.
 */
export function nineBoxSalary(
  people: EconPerson[],
  placementByEmail: Map<string, { potential: Level3; performance: Level3 }>,
  at: string,
): NineBoxSalary {
  const byCell = new Map<string, Array<{ x: NineBoxPerson; level: EconLevel | null }>>();
  const unplacedPeople: NineBoxPerson[] = [];
  let placed = 0;
  for (const p of people) {
    if (!p.talent || p.hourly || p.level === 'lead' || !isActiveAt(p, at)) continue;
    const x: NineBoxPerson = {
      key: p.key,
      name: p.name,
      avatarUrl: p.avatarUrl,
      level: p.level,
      levelLabel: p.level ? LEVEL_LABEL[p.level] : 'Без грейда',
      salary: salaryAt(p, at),
      dept: p.dept,
    };
    const pl = placementByEmail.get(normalizeEmail(p.email));
    if (!pl || !isLevel3(pl.potential) || !isLevel3(pl.performance)) {
      unplacedPeople.push(x);
      continue;
    }
    placed++;
    const k = `${pl.potential}_${pl.performance}`;
    byCell.set(k, [...(byCell.get(k) ?? []), { x, level: p.level }]);
  }
  const cells: NineBoxCell[] = [...DOWN_UP].reverse().flatMap((potential) =>
    DOWN_UP.map((performance) => {
      const list = byCell.get(`${potential}_${performance}`) ?? [];
      const pay = list.map((y) => y.x.salary).filter((s) => s > 0);
      return {
        potential,
        performance,
        title: NINE_BOX_TITLES[`${potential}_${performance}`],
        count: list.length,
        paidCount: pay.length,
        median: median(pay),
        mean: pay.length ? sum(pay) / pay.length : null,
        min: pay.length ? Math.min(...pay) : null,
        max: pay.length ? Math.max(...pay) : null,
        avgLevelLabel: avgLevelLabel(list.map((y) => y.level)),
        people: list.map((y) => y.x).sort(bySalary),
      };
    }),
  );
  return { at, cells, placed, unplaced: unplacedPeople.length, unplacedPeople: unplacedPeople.sort(byName) };
}

// ═══════════════════════ Итоги года ═══════════════════════

export type Insight = {
  key: string;
  tone: 'good' | 'bad' | 'neutral';
  /** Вывод одной фразой: с заглавной, без точки. */
  title: string;
  /** 1–2 предложения с цифрами: с заглавной, с точкой. */
  text: string;
  /** Строки yoyRows, которые подтверждают вывод. */
  metricKeys: string[];
};

/** Сколько выводов максимум. */
export const MAX_INSIGHTS = 6;

type Ctx = {
  cur: PeriodMetrics;
  prev: PeriodMetrics | null;
  complete: boolean;
  /** «к 2025 году» или «к тому же периоду 2025 года». */
  vs: string;
};

/** Вывод и его вес: 3 — тревожный, 2 — заметное изменение, 1 — «на уровне». */
type Ranked = Insight & { weight: number };

/** «7 декабря». */
function dayMonth(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTH_GENITIVE[Number(iso.slice(5, 7)) - 1]}`;
}

const MONTH_PREP = [
  'январе', 'феврале', 'марте', 'апреле', 'мае', 'июне',
  'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре',
];
/** «в декабре» по ключу месяца YYYY-MM. */
const inMonth = (key: string) => `в ${MONTH_PREP[Number(key.slice(5, 7)) - 1]}`;

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** «года» у периода с 1 января, иначе «периода»: «к началу года», «с начала периода». */
const ofPeriod = (m: PeriodMetrics) => (m.from.slice(5) === '01-01' ? 'года' : 'периода');
const peopleN = (n: number) => `${nf(n)} ${plural(n, PEOPLE_FORMS)}`;
/** «23,4 человека», «24 человека», «25 человек». */
function avgPeople(v: number): string {
  const r = r1(v);
  return `${nf(r, 1)} ${Number.isInteger(r) ? plural(r, PEOPLE_FORMS) : 'человека'}`;
}
const pctAbs = (v: number) => `${nf(v, 1)}%`;
const grew = (d: Dir) => (d === 'up' ? 'вырос' : 'снизился');
const pricier = (d: Dir) => (d === 'up' ? 'человек стал дороже' : 'человек стал дешевле');
const weightOf = (tone: Insight['tone'], notable: boolean) => (tone === 'bad' ? 3 : notable ? 2 : 1);

// ─── 1. ФОТ, численность и стоимость человека ─────────────────────────

function costInsight({ cur, prev, vs }: Ctx): Ranked | null {
  const base = { key: 'cost', tone: 'neutral' as const, metricKeys: ['avgFot', 'avgHead', 'fotPerHead'] };
  if (prev) {
    const dF = pctDelta(prev.avgFot, cur.avgFot);
    const dH = pctDelta(prev.avgHead, cur.avgHead);
    const dP = pctDelta(prev.fotPerHead, cur.fotPerHead);
    if (dF == null || dH == null || dP == null) return null;
    const F = dirOf(dF, FLAT_PCT)!;
    const P = dirOf(dP, FLAT_PCT)!;
    const title =
      F === 'flat' && P === 'flat'
        ? 'ФОТ и стоимость человека на уровне прошлого года'
        : F === 'flat'
          ? `ФОТ на уровне прошлого года, ${pricier(P)}`
          : P === 'flat'
            ? `ФОТ ${grew(F)}, стоимость человека — на уровне прошлого года`
            : `ФОТ ${grew(F)}, ${pricier(P)}`;
    return {
      ...base,
      title,
      text:
        `Среднемесячный ФОТ — ${fmtSignedPct(dF)} ${vs}, средняя численность — ${fmtSignedPct(dH)} ` +
        `(${avgPeople(cur.avgHead)} против ${nf(r1(prev.avgHead), 1)}). ФОТ на человека в месяц — ${fmtSignedPct(dP)}.`,
      weight: weightOf('neutral', F !== 'flat' || P !== 'flat'),
    };
  }
  // Первый год — с начала периода к концу
  const { start: s, end: e } = cur;
  if (!s.count || !e.count || s.fot <= 0) return null;
  const dF = pctDelta(s.fot, e.fot)!;
  const dP = pctDelta(s.fot / s.count, e.fot / e.count)!;
  const F = dirOf(dF, FLAT_PCT)!;
  const P = dirOf(dP, FLAT_PCT)!;
  const title =
    F === 'flat' && P === 'flat'
      ? 'ФОТ и стоимость человека почти не изменились'
      : F === 'flat'
        ? `ФОТ почти не изменился, ${pricier(P)}`
        : P === 'flat'
          ? `ФОТ ${grew(F)}, стоимость человека почти не изменилась`
          : `ФОТ ${grew(F)}, ${pricier(P)}`;
  return {
    ...base,
    metricKeys: ['headEnd', 'avgFot', 'fotPerHead'],
    title,
    text:
      `ФОТ на ${dayMonth(cur.to)} — ${fmtSignedPct(dF)} к началу ${ofPeriod(cur)}, ` +
      (s.count === e.count ? `численность не изменилась — ${peopleN(e.count)}. ` : `численность — с ${nf(s.count)} до ${nf(e.count)}. `) +
      `ФОТ на человека — ${fmtSignedPct(dP)}.`,
    weight: weightOf('neutral', F !== 'flat' || P !== 'flat'),
  };
}

// ─── 2. Ставки: медиана и те же люди ──────────────────────────────────

const enoughSame = (m: PeriodMetrics) => m.samePeopleN >= YOY_MIN_COUNT && m.samePeopleMedianPct != null;
const STAYED_WHOLE = 'тех, кто работал весь период без перерыва';
/** «из 23 проработавших весь период» — родительный падеж после «из». */
const STAYED_WHOLE_SHORT = 'проработавших весь период';

function ratesInsight({ cur, prev }: Ctx): Ranked | null {
  const base = { key: 'rates', tone: 'neutral' as const, metricKeys: ['medianEnd', 'samePeople'] };
  const sc = enoughSame(cur) ? cur.samePeopleMedianPct : null;
  if (prev) {
    // Медиана — только при 6+ людях в обеих точках (как showYoY)
    const dM =
      cur.end.count >= YOY_MIN_COUNT && prev.end.count >= YOY_MIN_COUNT ? pctDelta(prev.end.median, cur.end.median) : null;
    const sp = enoughSame(prev) ? prev.samePeopleMedianPct : null;
    if (dM == null && sc == null) return null;
    const M = dirOf(dM, FLAT_PCT);
    const mPart =
      M == null ? null : M === 'flat' ? 'медианная ставка на уровне прошлого года' : M === 'up' ? 'медианная ставка выросла' : 'медианная ставка снизилась';
    let sPart: string | null = null;
    let sNotable = false;
    if (sc != null) {
      const S = dirOf(sc, FLAT_PCT)!;
      if (S !== 'up') sPart = S === 'flat' ? 'у тех же людей ставки почти не изменились' : 'у тех же людей ставки снизились';
      else if (sp == null) sPart = 'у тех же людей ставки выросли';
      else {
        const G = dirOf(ppDiff(sc, sp), FLAT_PP)!;
        sPart = G === 'flat' ? 'у тех же людей рост как годом раньше' : G === 'up' ? 'у тех же людей рост быстрее' : 'у тех же людей рост медленнее';
        sNotable = G !== 'flat';
      }
    }
    const title = cap([mPart, sPart].filter(Boolean).join(', '));
    const parts: string[] = [];
    if (dM != null) parts.push(`Медианная ставка на ${dayMonth(cur.to)} — ${fmtSignedPct(dM)} к тому же дню ${yearOf(prev.to)} года.`);
    if (sc != null) {
      parts.push(
        `У ${STAYED_WHOLE}, медиана с начала ${ofPeriod(cur)} — ${fmtSignedPct(sc)}` +
          (sp != null ? ` против ${fmtSignedPct(sp)} годом раньше.` : '.'),
      );
    }
    return { ...base, title, text: parts.join(' '), weight: weightOf('neutral', (M != null && M !== 'flat') || sNotable) };
  }
  // Первый год: общая медиана и те же люди за один и тот же отрезок
  const overall =
    cur.start.count >= YOY_MIN_COUNT && cur.end.count >= YOY_MIN_COUNT ? pctDelta(cur.start.median, cur.end.median) : null;
  if (overall == null && sc == null) return null;
  const since = `к началу ${ofPeriod(cur)}`;
  const same = `у ${STAYED_WHOLE} (${peopleN(cur.samePeopleN)})`;
  if (sc == null) {
    const O = dirOf(overall, FLAT_PCT)!;
    return {
      ...base,
      title: O === 'flat' ? 'Медианная ставка почти не изменилась' : O === 'up' ? 'Медианная ставка выросла' : 'Медианная ставка снизилась',
      text: `Медианная ставка на ${dayMonth(cur.to)} — ${fmtSignedPct(overall!)} ${since}.`,
      weight: weightOf('neutral', O !== 'flat'),
    };
  }
  const S = dirOf(sc, FLAT_PCT)!;
  if (overall == null) {
    return {
      ...base,
      title: S === 'flat' ? 'Ставки у тех же людей почти не изменились' : S === 'up' ? 'Ставки у тех же людей выросли' : 'Ставки у тех же людей снизились',
      text: `${cap(same)}, медиана ставок на ${dayMonth(cur.to)} — ${fmtSignedPct(sc)} ${since}.`,
      weight: weightOf('neutral', S !== 'flat'),
    };
  }
  const G = dirOf(ppDiff(sc, overall), FLAT_PCT)!;
  const O = dirOf(overall, FLAT_PCT)!;
  const moved = (d: Dir) => (d === 'up' ? 'выросла' : d === 'down' ? 'снизилась' : 'почти не изменилась');
  const movedPl = (d: Dir) => (d === 'up' ? 'выросли' : d === 'down' ? 'снизились' : 'почти не изменились');
  const title =
    G === 'up'
      ? 'Общая медиана отстаёт от ставок тех же людей'
      : G === 'down'
        ? 'Общая медиана обгоняет ставки тех же людей'
        : O !== S
          ? `Медианная ставка ${moved(O)}, у тех же людей ставки ${movedPl(S)}`
          : S === 'flat'
            ? 'Ставки почти не изменились'
            : `Ставки ${movedPl(S)} — и в целом, и у тех же людей`;
  return {
    ...base,
    title,
    text:
      // Придаточное «кто работал…» закрывает запятая, пропуск сказуемого — тире: «, —»
      `Медианная ставка на ${dayMonth(cur.to)} — ${fmtSignedPct(overall)} ${since}, ${same}, — ${fmtSignedPct(sc)}.` +
      (G === 'flat' ? '' : ' Разница — за счёт смены состава: наймов и уходов.'),
    weight: weightOf('neutral', G !== 'flat' || S !== 'flat' || O !== 'flat'),
  };
}

// ─── 3. Повышения: сколько и какого размера ───────────────────────────
//
// «Повышений» — шаги журнала (raises), «повышенных» — люди (raisedPeople):
// заголовок говорит о той же цифре, что и первая фраза текста.

const enoughRaise = (m: PeriodMetrics) => m.raisePctN >= YOY_MIN_COUNT && m.raiseMedianPct != null;
const RAISE_FORMS: [string, string, string] = ['повышение', 'повышения', 'повышений'];

/**
 * Сравнение величины, которая сама — прирост (сумма повышений): «на 5,9%
 * меньше, чем годом раньше», а не «−5,9%» — минус читается как отрицательная
 * прибавка.
 */
function moreLess(d: number): string {
  const r = r1(d);
  if (r === 0) return 'столько же, сколько годом раньше';
  return `на ${nf(Math.abs(r), 1)}% ${r > 0 ? 'больше' : 'меньше'}, чем годом раньше`;
}

function raisesInsight({ cur, prev }: Ctx): Ranked | null {
  const base = { key: 'raises', tone: 'neutral' as const, metricKeys: ['raises', 'raisedPeople', 'raiseMedian', 'raiseSum'] };
  const c = cur.raises;
  /** «, у 22 человек» — сколько людей стоит за повышениями, если их меньше, чем повышений. */
  const whose = (m: PeriodMetrics) =>
    m.raisedPeople < m.raises ? ` у ${nf(m.raisedPeople)} ${plural(m.raisedPeople, ['человека', 'человек', 'человек'])}` : '';
  if (prev) {
    const p = prev.raises;
    if (c === 0) {
      return {
        ...base,
        title: p === 0 ? 'Повышений не было, как и годом раньше' : 'Повышений не было',
        text: p === 0 ? 'Ни одна ставка за период не выросла — как и годом раньше.' : `Годом раньше за тот же период — ${nf(p)} ${plural(p, RAISE_FORMS)}.`,
        weight: weightOf('neutral', p > 0),
      };
    }
    const C: Dir = p === 0 ? 'up' : dirOf(pctDelta(p, c), FLAT_PCT)!;
    const sizeKnown = enoughRaise(cur) && enoughRaise(prev);
    // Размер — по показанным (до десятых) медианам
    const Z = sizeKnown ? dirOf(ppDiff(cur.raiseMedianPct!, prev.raiseMedianPct!), FLAT_PP)! : null;
    const count = C === 'up' ? 'Повышений больше' : C === 'down' ? 'Повышений меньше' : 'Повышений столько же';
    let title: string;
    if (Z == null) title = C === 'flat' ? 'Повышений столько же, сколько годом раньше' : `${count}, чем годом раньше`;
    else if (C === 'flat' && Z === 'flat') title = 'Повышения на уровне прошлого года';
    else if (Z === 'flat') title = `${count}, размер — как годом раньше`;
    else if (C === 'flat') title = `${count}, но они ${Z === 'up' ? 'крупнее' : 'меньше'}`;
    else if ((C === 'up') === (Z === 'up')) title = `${count}, и они ${Z === 'up' ? 'крупнее' : 'скромнее'}`;
    else title = `${count}, но они ${Z === 'up' ? 'крупнее' : 'меньше'}`;
    let text =
      `Повышений — ${nf(c)}${whose(cur)} против ${nf(p)}${whose(prev)} годом раньше` +
      (prev.raisedPeople !== cur.raisedPeople && !whose(cur) && !whose(prev)
        ? ` (повышенных — ${peopleN(cur.raisedPeople)} против ${nf(prev.raisedPeople)})`
        : '') +
      '.';
    const dSum = pctDelta(prev.raiseSum, cur.raiseSum);
    const size = sizeKnown ? `Медианное повышение — ${pctAbs(cur.raiseMedianPct!)} против ${pctAbs(prev.raiseMedianPct!)}` : null;
    const add = dSum != null ? `сумма повышений в месяц — ${moreLess(dSum)}` : null;
    if (size || add) text += ` ${cap([size, add].filter(Boolean).join(', '))}.`;
    return { ...base, title, text, weight: weightOf('neutral', C !== 'flat' || (Z != null && Z !== 'flat')) };
  }
  // Первый год — сколько из проработавших весь период повышены, и вклад в ФОТ
  if (c === 0) {
    return { ...base, title: 'Повышений не было', text: 'Ни одна ставка за период не выросла.', weight: 1 };
  }
  const parts: string[] = [];
  let title: string;
  if (cur.stayed > 0) {
    const share = nf((cur.stayedRaised / cur.stayed) * 100, 0);
    title = cur.stayedRaised
      ? `Повышение ${plural(cur.stayedRaised, ['получил', 'получили', 'получили'])} ${nf(cur.stayedRaised)} из ${nf(cur.stayed)}`
      : 'У проработавших весь период повышений не было';
    parts.push(
      cur.stayedRaised
        ? `Повышение ${plural(cur.stayedRaised, ['получил', 'получили', 'получили'])} ${nf(cur.stayedRaised)} из ${nf(cur.stayed)} ${STAYED_WHOLE_SHORT} — ${share}%.`
        : `Ни у кого из ${STAYED_WHOLE} (${peopleN(cur.stayed)}), ставка не выросла.`,
    );
  } else {
    title = `Повышений — ${nf(c)}`;
  }
  const tail = [`всего повышений — ${nf(c)}${whose(cur)} (с нанятыми в периоде и ушедшими)`];
  if (enoughRaise(cur)) tail.push(`медианное повышение — ${pctAbs(cur.raiseMedianPct!)}`);
  if (cur.start.fot > 0) tail.push(`сумма повышений в месяц — ${pctAbs((cur.raiseSum / cur.start.fot) * 100)} ФОТ на начало ${ofPeriod(cur)}`);
  parts.push(cap(tail.join(', ')) + '.');
  return { ...base, title, text: parts.join(' '), weight: 2 };
}

// ─── 4. Найм и уходы ──────────────────────────────────────────────────

function flowText(m: PeriodMetrics): string {
  const parts = [`Наймов — ${nf(m.hires)}, уходов — ${nf(m.exits)}`];
  if (m.exits > 0) {
    parts.push(`из них по своей инициативе — ${nf(m.exitsBy.employee)}`);
    if (m.exitsBy.unknown > 0) parts.push(`инициатор не указан у ${nf(m.exitsBy.unknown)}`);
  }
  return parts.join(', ') + '.';
}

function netPart(m: PeriodMetrics): string {
  if (!m.hires && !m.exits) return 'ни наймов, ни уходов';
  return m.hires > m.exits ? 'наняли больше, чем ушло' : m.hires < m.exits ? 'ушло больше, чем наняли' : 'наняли столько же, сколько ушло';
}

function churnInsight({ cur, prev }: Ctx): Ranked | null {
  const base = { key: 'churn', metricKeys: ['hires', 'exits', 'turnover'] };
  if (prev) {
    const d = cur.turnover != null && prev.turnover != null ? ppDiff(cur.turnover, prev.turnover) : null;
    const T = dirOf(d, FLAT_PP);
    const tPart =
      T == null ? null : T === 'flat' ? 'текучесть на уровне прошлого года' : T === 'up' ? 'текучесть выросла' : 'текучесть снизилась';
    const tone: Insight['tone'] = T === 'up' ? 'bad' : T === 'down' ? 'good' : 'neutral';
    let text = flowText(cur);
    if (d != null) text += ` Текучесть — ${pctAbs(cur.turnover!)} против ${pctAbs(prev.turnover!)} годом раньше.`;
    return {
      ...base,
      tone,
      title: cap([tPart, netPart(cur)].filter(Boolean).join(', ')),
      text,
      weight: weightOf(tone, T != null && T !== 'flat'),
    };
  }
  let text = flowText(cur);
  if (cur.turnover != null) text += ` Текучесть — ${pctAbs(cur.turnover)} к средней численности.`;
  return { ...base, tone: 'neutral', title: cap(netPart(cur)), text, weight: weightOf('neutral', cur.hires !== cur.exits) };
}

// ─── 5. Доля в ФОТ компании ───────────────────────────────────────────

/** «за 9 из 12 месяцев» — если ФОТ компании известен не за все месяцы; иначе null. */
function coverageOf(m: PeriodMetrics): string | null {
  return m.companyMonths < m.months
    ? `за ${nf(m.companyMonths)} из ${nf(m.months)} ${plural(m.months, ['месяца', 'месяцев', 'месяцев'])}`
    : null;
}

/** « ФОТ компании известен за 9 из 12 месяцев, годом раньше — за 10 из 12.» или пусто. */
function coverageSentence(cur: PeriodMetrics, prev: PeriodMetrics | null): string {
  const a = coverageOf(cur);
  const b = prev ? coverageOf(prev) : null;
  if (!a && !b) return '';
  const parts = [a ? `ФОТ компании известен ${a}` : `ФОТ компании известен за все месяцы`];
  if (b) parts.push(`годом раньше — ${b}`);
  return ` ${parts.join(', ')}.`;
}

function shareInsight({ cur, prev }: Ctx): Ranked | null {
  const base = { key: 'share', tone: 'neutral' as const, metricKeys: ['share'] };
  if (prev && cur.companySharePct != null && prev.companySharePct != null) {
    const d = ppDiff(cur.companySharePct, prev.companySharePct);
    const D = dirOf(d, FLAT_PP)!;
    return {
      ...base,
      title:
        D === 'flat' ? 'Доля в ФОТ компании на уровне прошлого года' : D === 'up' ? 'Доля в ФОТ компании выросла' : 'Доля в ФОТ компании снизилась',
      text:
        `В среднем за период — ${fmtShare(cur.companySharePct)}% ФОТ компании против ${fmtShare(prev.companySharePct)}% годом раньше (${fmtPp(d)}).` +
        coverageSentence(cur, prev),
      weight: weightOf('neutral', D !== 'flat'),
    };
  }
  // Нет сравнения — с первого месяца периода к последнему
  const a = cur.shareFirst;
  const b = cur.shareLast;
  if (!a || !b || a.month === b.month || cur.companySharePct == null) return null;
  const d = ppDiff(b.pct, a.pct);
  const D = dirOf(d, FLAT_PP)!;
  return {
    ...base,
    title:
      D === 'flat' ? 'Доля в ФОТ компании почти не изменилась' : D === 'up' ? 'Доля в ФОТ компании выросла' : 'Доля в ФОТ компании снизилась',
    text:
      `${cap(inMonth(a.month))} — ${fmtShare(a.pct)}%, ${inMonth(b.month)} — ${fmtShare(b.pct)}% (${fmtPp(d)}); ` +
      `в среднем за период — ${fmtShare(cur.companySharePct)}%.` +
      coverageSentence(cur, null),
    weight: weightOf('neutral', D !== 'flat'),
  };
}

// ─── 6. 9-box: идут ли ставки за оценкой ──────────────────────────────

/** Сравниваем группы, где ставка есть хотя бы у двух: по одному человеку — уже не медиана. */
const NINE_BOX_MIN_GROUP = 2;
/**
 * Разница медиан крайних ступеней, % — с неё «ставки следуют» (good) или
 * «не следуют» (bad). Между FLAT_PCT и порогом — «немного выше / ниже», без
 * оценки: на группах в несколько человек такую разницу даёт и состав уровней.
 */
export const NINE_BOX_STRONG_PCT = 15;
const PERF_WORD: Record<Level3, string> = { high: 'высокой', mid: 'средней', low: 'низкой' };
const POT_WORD: Record<Level3, string> = { high: 'высоком', mid: 'среднем', low: 'низком' };
const PERF_NOM: Record<Level3, string> = { high: 'высокая', mid: 'средняя', low: 'низкая' };
const POT_NOM: Record<Level3, string> = { high: 'высокий', mid: 'средний', low: 'низкий' };

type AxisGroup = { level: Level3; pay: number[]; levels: Array<EconLevel | null> };

function axisGroups(nb: NineBoxSalary, axis: 'performance' | 'potential'): AxisGroup[] {
  return DOWN_UP.map((level) => {
    const cells = nb.cells.filter((c) => c[axis] === level);
    const ppl = cells.flatMap((c) => c.people);
    return { level, pay: ppl.map((x) => x.salary).filter((s) => s > 0), levels: ppl.map((x) => x.level) };
  });
}

function nineBoxInsight(nb: NineBoxSalary | null | undefined): Ranked | null {
  if (!nb) return null;
  for (const axis of ['performance', 'potential'] as const) {
    const groups = axisGroups(nb, axis).filter((g) => g.pay.length >= NINE_BOX_MIN_GROUP);
    if (groups.length < 2) continue;
    const low = groups[0];
    const high = groups[groups.length - 1];
    const diff = pctDelta(median(low.pay), median(high.pay));
    if (diff == null) continue;
    const D = dirOf(diff, FLAT_PCT)!;
    const strong = D !== 'flat' && r1(Math.abs(diff)) >= NINE_BOX_STRONG_PCT;
    const perf = axis === 'performance';
    // «Ставки немного выше при высокой производительности», «… при высоком потенциале»
    const atHigh = perf ? `при ${PERF_WORD[high.level]} производительности` : `при ${POT_WORD[high.level]} потенциале`;
    const title =
      D === 'flat'
        ? `Ставки не зависят от ${perf ? 'производительности' : 'потенциала'}`
        : !strong
          ? `Ставки немного ${D === 'up' ? 'выше' : 'ниже'} ${atHigh}`
          : D === 'up'
            ? `Ставки следуют ${perf ? 'производительности' : 'потенциалу'}`
            : `Ставки не следуют ${perf ? 'производительности' : 'потенциалу'}`;
    const tone: Insight['tone'] = !strong ? 'neutral' : D === 'up' ? 'good' : 'bad';
    const word = perf ? PERF_WORD : POT_WORD;
    const noun = perf ? 'производительности' : 'потенциале';
    const lvH = avgLevelLabel(high.levels);
    const lvL = avgLevelLabel(low.levels);
    const sizes = `${nf(high.pay.length)} и ${peopleN(low.pay.length)}` + (lvH && lvL ? `, средний уровень — ${lvH} и ${lvL}` : '');
    let text =
      D === 'flat'
        ? `Медианные ставки при ${word[high.level]} и ${word[low.level]} ${noun} почти равны: разница ${pctAbs(Math.abs(diff))} (${sizes}).`
        : `Медианная ставка при ${word[high.level]} ${noun} — на ${pctAbs(Math.abs(diff))} ${D === 'up' ? 'выше' : 'ниже'}, ` +
          `чем при ${word[low.level]} (${sizes}).`;
    // Самая дорогая клетка — по медиане, среди клеток, где ставка есть хотя бы у двух
    const top = nb.cells
      .filter((c) => c.paidCount >= NINE_BOX_MIN_GROUP && c.median != null)
      .sort((a, b) => b.median! - a.median!)[0];
    if (top) {
      text += ` Самая высокая медиана — в клетке «${top.title}»: ${POT_NOM[top.potential]} потенциал, ${PERF_NOM[top.performance]} производительность.`;
    }
    // Дополнение к «Зарплатам по 9-box» — выше остальных только тревожный
    return { key: 'nineBox', tone, title, text, metricKeys: [], weight: tone === 'bad' ? 3 : 1 };
  }
  return null;
}

/**
 * «Итоги года»: до 6 выводов по правилам, без выдумки — каждый опирается на
 * строки yoyRows (metricKeys). Порядок: тревожные, затем заметные изменения,
 * затем «на уровне прошлого года»; внутри — ФОТ, ставки, повышения, найм и
 * уходы, доля, 9-box. Без прошлого года — выводы из самого периода.
 */
export function yearInsights(
  cur: PeriodMetrics,
  prev: PeriodMetrics | null,
  opts?: { nineBox?: NineBoxSalary | null; complete?: boolean },
): Insight[] {
  const complete = opts?.complete ?? cur.to.slice(5) === '12-31';
  const prevYear = prev ? yearOf(prev.from) : null;
  const ctx: Ctx = {
    cur,
    prev,
    complete,
    vs: complete ? `к ${prevYear} году` : `к тому же периоду ${prevYear} года`,
  };
  const all = [costInsight(ctx), ratesInsight(ctx), raisesInsight(ctx), churnInsight(ctx), shareInsight(ctx), nineBoxInsight(opts?.nineBox)];
  return all
    .map((x, i) => (x ? { x, i } : null))
    .filter((y): y is { x: Ranked; i: number } => y != null)
    .sort((a, b) => b.x.weight - a.x.weight || a.i - b.i)
    .slice(0, MAX_INSIGHTS)
    .map(({ x }) => ({ key: x.key, tone: x.tone, title: x.title, text: x.text, metricKeys: x.metricKeys }));
}
