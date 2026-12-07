import { describe, expect, it } from 'vitest';
import {
  bridge,
  churn,
  econWindow,
  monthlySeries,
  type CompanyStats,
  type EconPerson,
  type ReasonGroup,
} from '../economics';
import {
  avgLevelLabel,
  FLAT_PCT,
  MAX_INSIGHTS,
  NINE_BOX_STRONG_PCT,
  nineBoxSalary,
  periodMetrics,
  yearInsights,
  yearOptions,
  yearPeriod,
  yoyRows,
  type Level3,
  type NineBoxSalary,
  type PeriodMetrics,
} from '../economicsYear';

// Все люди, суммы и причины выдуманы.
const K = 1000;
const TODAY = '2026-12-08';

function person(over: Partial<EconPerson> & { salary?: number; hired?: string; left?: string | null }): EconPerson {
  const { salary = 100 * K, hired = '2024-03-01', left = null, ...rest } = over;
  const key = rest.key ?? Math.random().toString(36).slice(2);
  const level = rest.level === undefined ? 'middle' : rest.level;
  const hourly = rest.hourly ?? false;
  return {
    key,
    email: `${key}@ida.test`,
    name: rest.name ?? `Тест ${key}`,
    avatarUrl: null,
    dept: 'navigator',
    hourly,
    talent: !hourly && level !== 'lead',
    stints: [{ from: hired, to: left }],
    steps: [{ date: '1970-01-01', salary }],
    noHistory: false,
    planned: null,
    exit: null,
    ...rest,
    level,
  };
}

const steps = (...xs: Array<[string, number]>) => xs.map(([date, s]) => ({ date, salary: s * K }));
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

// ─── Год ──────────────────────────────────────────────────────────────

describe('yearOptions и yearPeriod', () => {
  it('годы — с 2025 (TRACK_SINCE) по текущий, по возрастанию', () => {
    expect(yearOptions(TODAY)).toEqual([2025, 2026]);
    expect(yearOptions('2025-03-01')).toEqual([2025]);
    expect(yearOptions('2028-01-01')).toEqual([2025, 2026, 2027, 2028]);
  });

  it('текущий год — по сегодня, не закончен; сравнение — тот же период год назад', () => {
    expect(yearPeriod(2026, TODAY)).toEqual({
      year: 2026,
      from: '2026-01-01',
      to: '2026-12-08',
      complete: false,
      prev: { from: '2025-01-01', to: '2025-12-08' },
    });
  });

  it('прошлый год — целиком и закончен; у 2025 сравнения нет — раньше TRACK_SINCE', () => {
    expect(yearPeriod(2025, TODAY)).toEqual({ year: 2025, from: '2025-01-01', to: '2025-12-31', complete: true, prev: null });
    expect(yearPeriod(2027, '2028-03-01').prev).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('31 декабря — год уже закончен', () => {
    expect(yearPeriod(2026, '2026-12-31')).toMatchObject({ to: '2026-12-31', complete: true });
    expect(yearPeriod(2026, '2026-12-30').complete).toBe(false);
  });

  it('29 февраля — тот же период год назад по 28-е', () => {
    expect(yearPeriod(2028, '2028-02-29').prev).toEqual({ from: '2027-01-01', to: '2027-02-28' });
  });

  it('будущий год — пустой период из одного дня', () => {
    expect(yearPeriod(2027, TODAY)).toMatchObject({ from: '2027-01-01', to: '2027-01-01', complete: false });
  });
});

// ─── Показатели периода ───────────────────────────────────────────────

const reasons: ReasonGroup[] = [
  { id: 'r1', title: 'Условия труда', initiator: 'employee', subs: [] },
  { id: 'r2', title: 'Оптимизация', initiator: 'company', subs: [] },
];

const team: EconPerson[] = [
  // Работает всё время: повышения 01.04.2025 и 01.03.2026
  person({ key: 'a', steps: steps(['1970-01-01', 100], ['2025-04-01', 110], ['2026-03-01', 120]) }),
  // Повышение с 1 января 2026 — повышение 2026-го (как в bridge), дальше ещё два
  person({
    key: 'b',
    level: 'senior',
    steps: steps(['1970-01-01', 150], ['2026-01-01', 160], ['2026-07-01', 170], ['2026-09-01', 176]),
  }),
  // Перерыв: ушёл 20.03.2026, вернулся 01.06.2026 с новой ставкой — уход и найм
  person({
    key: 'c',
    stints: [
      { from: '2021-02-01', to: '2026-03-20' },
      { from: '2026-06-01', to: null },
    ],
    steps: steps(['1970-01-01', 90], ['2026-06-01', 120]),
  }),
  // Ушёл 31.08.2026, причина HR — по своей инициативе; повышение перед уходом — не повышение
  person({
    key: 'd',
    hired: '2020-01-01',
    left: '2026-08-31',
    steps: steps(['1970-01-01', 130], ['2026-02-01', 140]),
    exit: { reasonId: 'r1', subId: null, gradesType: null, note: null },
  }),
  // Нанят и ушёл в 2025: испытательный срок (тип из Грейдов)
  person({
    key: 'e',
    hired: '2025-02-03',
    left: '2025-04-30',
    salary: 70 * K,
    exit: { reasonId: null, subId: null, gradesType: 'probation', note: null },
  }),
  // Ушёл в 2025 по своей инициативе (тип из Грейдов)
  person({
    key: 'g',
    hired: '2019-01-01',
    left: '2025-10-15',
    exit: { reasonId: null, subId: null, gradesType: 'voluntary', note: null },
  }),
  // Нанят в 2026; рост после найма — не повышение, а ставка найма (как в bridge)
  person({ key: 'f', hired: '2026-04-06', steps: steps(['2026-04-06', 80], ['2026-10-01', 90]) }),
  // Почасовщик: в ФОТ и в повышениях, но не в процентах
  person({ key: 'h', hourly: true, steps: steps(['1970-01-01', 50], ['2026-05-01', 60]) }),
];

// ФОТ компании: январь — апрель и август — октябрь; май и ноябрь — из прошлого месяца, июнь, июль, декабрь — нет
const company: CompanyStats = {
  fotByMonth: {
    '2026-01': 5000 * K, '2026-02': 5000 * K, '2026-03': 5000 * K, '2026-04': 5000 * K,
    '2026-08': 6000 * K, '2026-09': 6000 * K, '2026-10': 6000 * K,
  },
  headcountByMonth: {},
  exitsByMonth: {},
};
const ds = { company, reasons };
const p26 = yearPeriod(2026, TODAY);
const m26 = periodMetrics(team, ds, p26.from, p26.to);
const m25 = periodMetrics(team, ds, p26.prev!.from, p26.prev!.to);

describe('periodMetrics', () => {
  it('месячные точки — те же, что у «Динамики по месяцам»', () => {
    const series = monthlySeries(team, company, TODAY).filter((m) => m.key >= '2026-01');
    expect(m26.months).toBe(12);
    expect(series.map((m) => m.count)).toEqual([5, 5, 4, 5, 5, 6, 6, 6, 5, 5, 5, 5]);
    expect(m26.avgHead).toBeCloseTo(62 / 12, 10);
    expect(m26.sumFot).toBe(sum(series.map((m) => m.fot)));
    expect(m26.avgFot).toBeCloseTo(m26.sumFot / 12, 6);
    expect(m26.fotPerHead).toBeCloseTo(m26.avgFot / m26.avgHead, 6);
    // Прошлый период — те же месяцы с точкой декабря 8-го
    const prev = monthlySeries(team, company, '2025-12-08', '2025-01-01');
    expect(prev.at(-1)!.at).toBe('2025-12-08');
    expect(m25.sumFot).toBe(sum(prev.map((m) => m.fot)));
  });

  it('начало периода — перешедшие из прошлого по ставкам на 31 декабря, конец — срез', () => {
    expect(m26.start).toEqual({ count: 5, fot: (110 + 150 + 90 + 130 + 50) * K, median: 120 * K, paidCount: 4 });
    expect(m26.start.fot).toBe(bridge(team, econWindow(TODAY)).start);
    // 2025: база — 31.12.2024
    expect(m25.start).toMatchObject({ count: 6, fot: (100 + 150 + 90 + 130 + 100 + 50) * K });
    expect(m26.end).toEqual({ count: 5, fot: (120 + 176 + 120 + 90 + 60) * K, median: 120 * K, paidCount: 4 });
  });

  it('наймы и уходы: вернувшийся — уход и найм; инициатор — HR, иначе Грейды; у ухода на перерыв — не указан', () => {
    expect([m26.hires, m26.exits]).toEqual([2, 2]);
    expect(m26.exitsBy).toEqual({ employee: 1, company: 0, unknown: 1 });
    expect([m25.hires, m25.exits]).toEqual([1, 2]);
    expect(m25.exitsBy).toEqual({ employee: 1, company: 1, unknown: 0 });
    expect(m26.turnover).toBeCloseTo((2 / (62 / 12)) * 100, 6);
  });

  it('наймы, уходы и инициатор — те же, что у churn() на том же окне', () => {
    const series = monthlySeries(team, company, TODAY, '2026-01-01');
    const c = churn(team, reasons, { today: TODAY, jan1: '2026-01-01', yearAgo: '2025-12-31', yearEnd: '2026-12-31' }, series);
    expect([c.hires, c.exits, c.byEmployee, c.byCompany, c.unknown]).toEqual([
      m26.hires, m26.exits, m26.exitsBy.employee, m26.exitsBy.company, m26.exitsBy.unknown,
    ]);
  });

  it('повышения — пошагово: с 1 января, после испытательного у нанятого и у ушедшего — тоже', () => {
    // a +10; b +10 (1 января), +10, +6; d +10 до ухода; f +10 после найма; почасовщик +10.
    // c вернулся с новой ставкой — найм, шаг найма f — стартовая ставка
    expect(m26).toMatchObject({ raises: 7, raisedPeople: 5, raiseSum: 66 * K, raisePctN: 6, stayed: 3, stayedRaised: 3 });
    const pcts = [10 / 110, 10 / 150, 10 / 160, 6 / 170, 10 / 130, 10 / 80].map((x) => x * 100).sort((x, y) => x - y);
    expect(m26.raiseMedianPct).toBeCloseTo((pcts[2] + pcts[3]) / 2, 6);
    expect(m26.raiseMeanPct).toBeCloseTo(sum(pcts) / 6, 6);
    expect(m25).toMatchObject({ raises: 1, raisedPeople: 1, raiseSum: 10 * K, raiseMedianPct: 10, stayed: 5, stayedRaised: 1 });
  });

  it('«Куда ушли деньги» не меняется: там повышения ушедшего и нанятого — часть ухода и найма', () => {
    const b = bridge(team, econWindow(TODAY));
    expect([b.raiseCount, b.raises]).toEqual([3, 46 * K]);
    // Разница — повышение d перед уходом и f после найма
    expect(m26.raiseSum - b.raises).toBe(20 * K);
  });

  it('шаг найма, возвращения и шаг в перерыв — не повышения; понижение — тоже', () => {
    const x = person({
      key: 'x',
      stints: [
        { from: '2022-01-10', to: '2026-03-20' },
        { from: '2026-06-01', to: null },
      ],
      // Запись в перерыв (в Грейдах его нет) и ставка возвращения — мимо; понижение — мимо
      steps: steps(['1970-01-01', 100], ['2026-02-01', 95], ['2026-04-01', 105], ['2026-06-01', 120], ['2026-09-01', 130]),
    });
    const m = periodMetrics([x], ds, '2026-01-01', TODAY);
    expect(m).toMatchObject({ raises: 1, raisedPeople: 1, raiseSum: 10 * K, stayed: 0, stayedRaised: 0 });
  });

  it('медиана у тех же людей — cohortMedianChange', () => {
    // Без почасовщика и без вернувшегося: a 110 → 120, b 150 (на 31 декабря) → 176
    expect(m26.samePeopleN).toBe(2);
    expect(m26.samePeopleMedianPct).toBeCloseTo(((120 + 176) / 2 / ((110 + 150) / 2) - 1) * 100, 6);
  });

  it('1 января: повышение — этого года, нанятый — найм, ушедший 31 декабря — уход прошлого', () => {
    const edge = [
      person({ key: 'r', steps: steps(['1970-01-01', 100], ['2026-01-01', 110]) }),
      person({ key: 'n', hired: '2026-01-01', salary: 90 * K }),
      person({ key: 'x', hired: '2020-01-01', left: '2025-12-31', salary: 120 * K }),
      person({
        key: 'back',
        stints: [
          { from: '2021-01-01', to: '2025-12-31' },
          { from: '2026-01-01', to: null },
        ],
        steps: steps(['1970-01-01', 100], ['2026-01-01', 105]),
      }),
    ];
    const m = periodMetrics(edge, ds, '2026-01-01', TODAY);
    const m0 = periodMetrics(edge, ds, '2025-01-01', '2025-12-31');
    expect(m.start).toMatchObject({ count: 1, fot: 100 * K });
    expect(m).toMatchObject({ hires: 2, exits: 0, stayed: 1, stayedRaised: 1, raisedPeople: 1, raises: 1, raiseSum: 10 * K });
    expect(m0).toMatchObject({ exits: 2, hires: 0 });
    const b = bridge(edge, econWindow(TODAY));
    expect([b.start, b.raises, b.hireCount, b.leaverCount]).toEqual([m.start.fot, m.raiseSum, 2, 0]);
  });

  it('доля в ФОТ компании — только по месяцам, где он есть', () => {
    const series = monthlySeries(team, company, TODAY, '2026-01-01');
    const known = series.filter((m) => m.companyFot != null);
    expect(known.map((m) => m.key)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(m26.companyMonths).toBe(9);
    expect(m26.companyFot).toBe(49000 * K);
    expect(m26.companySharePct).toBeCloseTo((sum(known.map((m) => m.fot)) / (49000 * K)) * 100, 6);
    expect(m26.shareFirst).toEqual({ month: '2026-01', pct: series[0].share });
    expect(m26.shareLast!.month).toBe('2026-11');
    expect(m25).toMatchObject({ companyFot: null, companySharePct: null, companyMonths: 0, shareFirst: null, shareLast: null });
  });
});

// ─── Год к году ───────────────────────────────────────────────────────

function pm(over: Partial<PeriodMetrics> = {}): PeriodMetrics {
  return {
    from: '2026-01-01',
    to: '2026-12-08',
    months: 12,
    start: { count: 20, fot: 2000 * K, median: 100 * K, paidCount: 19 },
    end: { count: 20, fot: 2000 * K, median: 100 * K, paidCount: 19 },
    avgHead: 20,
    avgFot: 2000 * K,
    sumFot: 24000 * K,
    fotPerHead: 100 * K,
    hires: 4,
    exits: 3,
    exitsBy: { employee: 2, company: 1, unknown: 0 },
    turnover: 15,
    stayed: 17,
    stayedRaised: 8,
    raises: 8,
    raisedPeople: 8,
    raiseMedianPct: 10,
    raiseMeanPct: 11,
    raisePctN: 8,
    raiseSum: 80 * K,
    samePeopleMedianPct: 8,
    samePeopleN: 17,
    companyFot: 240000 * K,
    companySharePct: 10,
    companyMonths: 12,
    shareFirst: { month: '2026-01', pct: 9.8 },
    shareLast: { month: '2026-12', pct: 10.2 },
    ...over,
  };
}
const prevPm = (over: Partial<PeriodMetrics> = {}) => pm({ from: '2025-01-01', to: '2025-12-08', ...over });

describe('yoyRows', () => {
  const rows = yoyRows(
    pm({ avgFot: 2100 * K, exits: 5, turnover: 25, companySharePct: 11.5, hires: 3, avgHead: 21.26, raiseSum: 90 * K }),
    prevPm({ exits: 3, turnover: 15.5, companySharePct: 10, hires: 0, avgHead: 20.04, raiseSum: 0 }),
  );
  const row = (k: string) => rows.find((r) => r.key === k)!;

  it('строки и группы — по порядку', () => {
    expect(rows.map((r) => `${r.group}:${r.key}`)).toEqual([
      'team:headEnd', 'team:avgHead', 'team:hires', 'team:exits', 'team:turnover',
      'money:avgFot', 'money:sumFot', 'money:fotPerHead', 'money:medianEnd', 'money:samePeople',
      'raises:raises', 'raises:raisedPeople', 'raises:raiseMedian', 'raises:raiseSum',
      'share:share',
    ]);
    expect(rows.every((r) => r.label[0] === r.label[0].toUpperCase() && r.hint)).toBe(true);
  });

  it('изменение: у сумм — %, у людей и счётчиков — разница, у процентов — п.п.', () => {
    expect(rows.map((r) => `${r.key}:${r.deltaKind}`)).toEqual([
      'headEnd:abs', 'avgHead:abs', 'hires:abs', 'exits:abs', 'turnover:pp',
      'avgFot:pct', 'sumFot:pct', 'fotPerHead:pct', 'medianEnd:pct', 'samePeople:pp',
      'raises:abs', 'raisedPeople:abs', 'raiseMedian:pp', 'raiseSum:pct',
      'share:pp',
    ]);
    expect(row('avgFot').delta).toBeCloseTo(5, 10);
    expect(row('turnover').delta).toBeCloseTo(9.5, 10);
    expect(row('share')).toMatchObject({ unit: 'pct', cur: 11.5, prev: 10 });
    expect(row('share').delta).toBeCloseTo(1.5, 10);
    expect(row('exits').delta).toBe(2);
    expect(row('headEnd').delta).toBe(0);
    // Средняя численность — из значений до десятых, как их покажут: 21,3 − 20,0
    expect(row('avgHead').delta).toBe(1.3);
  });

  it('тон — только у уходов и текучести; рост ФОТ и доли — нейтральный', () => {
    expect(row('exits').tone).toBe('bad');
    // Направление уходов — по относительному изменению: +1 к 40 (2,5%) — на уровне
    const many = yoyRows(pm({ exits: 41 }), prevPm({ exits: 40 }));
    expect(many.find((r) => r.key === 'exits')).toMatchObject({ delta: 1, tone: 'neutral' });
    // С нуля — рост
    const fromZero = yoyRows(pm({ exits: 1 }), prevPm({ exits: 0 }));
    expect(fromZero.find((r) => r.key === 'exits')).toMatchObject({ delta: 1, tone: 'bad' });
    expect(row('turnover').tone).toBe('bad');
    expect(row('avgFot').tone).toBe('neutral');
    expect(row('share').tone).toBe('neutral');
    const better = yoyRows(pm({ exits: 2, turnover: 10 }), prevPm());
    expect(better.find((r) => r.key === 'turnover')!.tone).toBe('good');
    // Меньше 1 п.п. — на уровне прошлого года
    const flat = yoyRows(pm({ turnover: 15.4 }), prevPm());
    expect(flat.find((r) => r.key === 'turnover')!.tone).toBe('neutral');
  });

  it('прошлое — 0: у счётчиков разница есть, у сумм — нет; нет прошлого — изменения нет', () => {
    expect(row('hires')).toMatchObject({ cur: 3, prev: 0, delta: 3, deltaKind: 'abs' });
    expect(row('raiseSum')).toMatchObject({ cur: 90 * K, prev: 0, delta: null, deltaKind: 'pct' });
    const first = yoyRows(pm(), null);
    expect(first.every((r) => r.prev == null && r.delta == null && r.tone === 'neutral')).toBe(true);
    const noShare = yoyRows(pm({ companySharePct: null }), prevPm());
    expect(noShare.find((r) => r.key === 'share')).toMatchObject({ cur: null, delta: null });
  });

  it('«Ушли» — с подстрокой «По своей инициативе»', () => {
    expect(row('exits').sub).toEqual({ label: 'По своей инициативе', cur: 2, prev: 2 });
  });

  it('медианы на малой выборке — без изменения, с n', () => {
    const r = yoyRows(
      pm({ samePeopleN: 4, raisePctN: 5, end: { count: 5, fot: 500 * K, median: 110 * K, paidCount: 5 } }),
      prevPm(),
    );
    const get = (k: string) => r.find((x) => x.key === k)!;
    expect(get('samePeople')).toMatchObject({ delta: null, n: { cur: 4, prev: 17 } });
    expect(get('raiseMedian')).toMatchObject({ delta: null, n: { cur: 5, prev: 8 } });
    expect(get('medianEnd')).toMatchObject({ delta: null, n: { cur: 5, prev: 20 } });
    // Хватает людей — считаем
    expect(row('medianEnd').delta).toBe(0);
    expect(row('samePeople').delta).toBe(0);
  });
});

// ─── Итоги года ───────────────────────────────────────────────────────

function wellFormed(list: ReturnType<typeof yearInsights>) {
  for (const x of list) {
    expect(x.title[0], x.title).toBe(x.title[0].toUpperCase());
    expect(x.title.endsWith('.'), x.title).toBe(false);
    expect(x.text[0], x.text).toBe(x.text[0].toUpperCase());
    expect(x.text.endsWith('.'), x.text).toBe(true);
    // Рублей в выводах нет — только проценты и люди
    expect(x.text, x.text).not.toMatch(/тыс\.|млн|₽/);
  }
}

describe('yearInsights — сравнение с прошлым годом', () => {
  const prev = prevPm();
  // ФОТ +1% при численности −5% — человек дороже; повышений больше, но они меньше;
  // доля +1,5 п.п.; текучесть ниже
  const cur = pm({
    avgFot: 2020 * K,
    avgHead: 19,
    fotPerHead: (2020 * K) / 19,
    raisedPeople: 11,
    raises: 12,
    raiseMedianPct: 7,
    raisePctN: 11,
    raiseSum: 85 * K,
    companySharePct: 11.5,
    exits: 2,
    turnover: 10.5,
    samePeopleMedianPct: 5,
  });
  const list = yearInsights(cur, prev, { complete: false });
  const by = (k: string) => list.find((x) => x.key === k)!;

  it('ФОТ на уровне прошлого года (меньше 3%), человек стал дороже', () => {
    expect(by('cost').title).toBe('ФОТ на уровне прошлого года, человек стал дороже');
    expect(by('cost').text).toBe(
      'Среднемесячный ФОТ — +1% к тому же периоду 2025 года, средняя численность — −5% (19 человек против 20). ' +
        'ФОТ на человека в месяц — +6,3%.',
    );
    expect(by('cost').metricKeys).toEqual(['avgFot', 'avgHead', 'fotPerHead']);
  });

  it('повышений больше, но они меньше', () => {
    expect(by('raises').title).toBe('Повышений больше, но они меньше');
    expect(by('raises').text).toBe(
      'Повышений — 12 у 11 человек против 8 годом раньше. ' +
        'Медианное повышение — 7% против 10%, сумма повышений в месяц — на 6,3% больше, чем годом раньше.',
    );
  });

  it('доля в ФОТ компании — в п.п.; текучесть ниже — good', () => {
    expect(by('share').title).toBe('Доля в ФОТ компании выросла');
    expect(by('share').text).toBe('В среднем за период — 11,5% ФОТ компании против 10,0% годом раньше (+1,5 п.п.).');
    expect(by('churn')).toMatchObject({ tone: 'good', title: 'Текучесть снизилась, наняли больше, чем ушло' });
    expect(by('churn').text).toBe(
      'Наймов — 4, уходов — 2, из них по своей инициативе — 2. Текучесть — 10,5% против 15% годом раньше.',
    );
  });

  it('ставки: медиана на уровне, у тех же людей рост медленнее', () => {
    expect(by('rates').title).toBe('Медианная ставка на уровне прошлого года, у тех же людей рост медленнее');
    expect(by('rates').text).toBe(
      'Медианная ставка на 8 декабря — 0% к тому же дню 2025 года. ' +
        'У тех, кто работал весь период без перерыва, медиана с начала года — +5% против +8% годом раньше.',
    );
  });

  it('оформление: заглавная, точка только в тексте, без рублей; не больше 6', () => {
    wellFormed(list);
    expect(list.length).toBeLessThanOrEqual(MAX_INSIGHTS);
  });

  it('«на уровне прошлого года» — тоже вывод, его не выбрасываем; идёт после заметных', () => {
    const same = yearInsights(pm(), prevPm(), { complete: false });
    expect(same.map((x) => x.title)).toEqual([
      'ФОТ и стоимость человека на уровне прошлого года',
      'Медианная ставка на уровне прошлого года, у тех же людей рост как годом раньше',
      'Повышения на уровне прошлого года',
      'Текучесть на уровне прошлого года, наняли больше, чем ушло',
      'Доля в ФОТ компании на уровне прошлого года',
    ]);
    // Заметное изменение — выше «на уровне», тревожное — выше всех
    const worse = yearInsights(pm({ turnover: 25, exits: 5, companySharePct: 12 }), prevPm(), { complete: false });
    expect(worse.map((x) => x.key).slice(0, 2)).toEqual(['churn', 'share']);
    expect(worse[0]).toMatchObject({ tone: 'bad', title: 'Текучесть выросла, ушло больше, чем наняли' });
  });

  it('закончившийся год — «к 2025 году», текущий — «к тому же периоду»', () => {
    const done = yearInsights(pm({ to: '2026-12-31' }), prevPm({ to: '2025-12-31' }));
    expect(done.find((x) => x.key === 'cost')!.text).toContain('к 2025 году');
    expect(by('cost').text).toContain('к тому же периоду 2025 года');
    for (const x of list) expect(x.text + x.title).not.toMatch(/за год|итогам года|весь год/);
  });

  it('малые выборки — без размера повышений и медиан', () => {
    const small = yearInsights(pm({ raisePctN: 3, samePeopleN: 3, end: { count: 4, fot: 400 * K, median: 100 * K, paidCount: 4 } }), prevPm(), {
      complete: false,
    });
    expect(small.find((x) => x.key === 'raises')!.title).toBe('Повышений столько же, сколько годом раньше');
    expect(small.find((x) => x.key === 'rates')).toBeUndefined();
  });

  it('повышений не было', () => {
    const none = yearInsights(pm({ raisedPeople: 0, raises: 0, raiseSum: 0, raiseMedianPct: null, raisePctN: 0 }), prevPm(), { complete: false });
    expect(none.find((x) => x.key === 'raises')).toMatchObject({
      title: 'Повышений не было',
      text: 'Годом раньше за тот же период — 8 повышений.',
    });
  });

  it('заголовок — о той же цифре, что в тексте: повышений столько же, повышенных — больше', () => {
    const x = yearInsights(
      pm({ raises: 20, raisedPeople: 18, raiseMedianPct: 7, raisePctN: 20, raiseSum: 75 * K }),
      prevPm({ raises: 20, raisedPeople: 15, raisePctN: 20 }),
      { complete: false },
    ).find((y) => y.key === 'raises')!;
    expect(x.title).toBe('Повышений столько же, но они меньше');
    expect(x.text).toBe(
      'Повышений — 20 у 18 человек против 20 у 15 человек годом раньше. ' +
        'Медианное повышение — 7% против 10%, сумма повышений в месяц — на 6,3% меньше, чем годом раньше.',
    );
  });

  it('п.п. — из показанных значений: 10,3% → 10,8% — это +0,5 п.п.', () => {
    const x = yearInsights(pm({ companySharePct: 10.84 }), prevPm({ companySharePct: 10.26 }), { complete: false });
    expect(x.find((y) => y.key === 'share')!.text).toBe('В среднем за период — 10,8% ФОТ компании против 10,3% годом раньше (+0,5 п.п.).');
    const first = yearInsights(pm({ shareFirst: { month: '2026-01', pct: 10.26 }, shareLast: { month: '2026-11', pct: 10.84 } }), null);
    expect(first.find((y) => y.key === 'share')!.text).toContain('В январе — 10,3%, в ноябре — 10,8% (+0,5 п.п.)');
    const rows = yoyRows(pm({ companySharePct: 10.84 }), prevPm({ companySharePct: 10.26 }));
    expect(rows.find((r) => r.key === 'share')!.delta).toBe(0.5);
  });

  it('ФОТ компании известен не за все месяцы — так и пишем', () => {
    const x = yearInsights(pm({ companyMonths: 9 }), prevPm(), { complete: false }).find((y) => y.key === 'share')!;
    expect(x.text).toContain('ФОТ компании известен за 9 из 12 месяцев.');
  });
});

describe('yearInsights — первый год (сравнивать не с чем)', () => {
  const list = yearInsights(
    pm({
      from: '2025-01-01',
      to: '2025-12-31',
      start: { count: 20, fot: 2000 * K, median: 100 * K, paidCount: 19 },
      end: { count: 24, fot: 2600 * K, median: 104 * K, paidCount: 23 },
      hires: 7,
      exits: 3,
      turnover: 13.6,
      samePeopleMedianPct: 9,
      samePeopleN: 16,
      stayed: 17,
      stayedRaised: 9,
      raisedPeople: 9,
      raises: 9,
      raiseSum: 90 * K,
      shareFirst: { month: '2025-01', pct: 9.6 },
      shareLast: { month: '2025-12', pct: 11.1 },
      companySharePct: 10.4,
    }),
    null,
    { complete: true },
  );
  const by = (k: string) => list.find((x) => x.key === k)!;

  it('выводы из самого периода — без «прошлого года»', () => {
    expect(list.map((x) => x.key)).toEqual(['cost', 'rates', 'raises', 'churn', 'share']);
    for (const x of list) expect(x.title + x.text).not.toMatch(/прошлого года|годом раньше/);
    wellFormed(list);
  });

  it('ФОТ и численность — с начала периода к концу', () => {
    expect(by('cost').title).toBe('ФОТ вырос, человек стал дороже');
    expect(by('cost').text).toBe('ФОТ на 31 декабря — +30% к началу года, численность — с 20 до 24. ФОТ на человека — +8,3%.');
  });

  it('ставки: общая медиана отстаёт от тех же людей — разница за счёт состава', () => {
    expect(by('rates').title).toBe('Общая медиана отстаёт от ставок тех же людей');
    expect(by('rates').text).toBe(
      'Медианная ставка на 31 декабря — +4% к началу года, у тех, кто работал весь период без перерыва (16 человек), — +9%. ' +
        'Разница — за счёт смены состава: наймов и уходов.',
    );
  });

  it('повышения — доля проработавших весь период, всего повышений и сумма', () => {
    expect(by('raises').title).toBe('Повышение получили 9 из 17');
    expect(by('raises').text).toBe(
      'Повышение получили 9 из 17 проработавших весь период — 53%. ' +
        'Всего повышений — 9 (с нанятыми в периоде и ушедшими), медианное повышение — 10%, сумма повышений в месяц — 4,5% ФОТ на начало года.',
    );
  });

  it('найм и уходы, доля — с первого месяца к последнему', () => {
    expect(by('churn')).toMatchObject({ tone: 'neutral', title: 'Наняли больше, чем ушло' });
    expect(by('churn').text).toBe('Наймов — 7, уходов — 3, из них по своей инициативе — 2. Текучесть — 13,6% к средней численности.');
    expect(by('share').title).toBe('Доля в ФОТ компании выросла');
    expect(by('share').text).toBe('В январе — 9,6%, в декабре — 11,1% (+1,5 п.п.); в среднем за период — 10,4%.');
  });
});

// ─── 9-box ────────────────────────────────────────────────────────────

describe('nineBoxSalary', () => {
  const AT = '2026-12-08';
  const ppl = [
    person({ key: 'star1', level: 'senior', salary: 200 * K }),
    person({ key: 'star2', level: 'stardiz', salary: 220 * K }),
    person({ key: 'core1', level: 'middle', salary: 120 * K }),
    person({ key: 'core2', level: 'middle_plus', salary: 130 * K }),
    person({ key: 'core3', level: 'middle', salary: 0 }),
    person({ key: 'low1', level: 'junior', salary: 70 * K }),
    person({ key: 'low2', level: 'junior_plus', salary: 80 * K }),
    person({ key: 'new', level: null, name: 'Аня Новая' }),
    person({ key: 'lead', level: 'lead', salary: 300 * K }),
    person({ key: 'hourly', hourly: true }),
    // Билд без грейдов — не в талантах
    person({ key: 'comm', level: null, talent: false }),
    person({ key: 'gone', left: '2026-06-30' }),
  ];
  const place = (potential: Level3, performance: Level3) => ({ potential, performance });
  const placements = new Map([
    ['star1@ida.test', place('high', 'high')],
    ['star2@ida.test', place('high', 'high')],
    ['core1@ida.test', place('mid', 'mid')],
    ['core2@ida.test', place('mid', 'mid')],
    ['core3@ida.test', place('mid', 'mid')],
    ['low1@ida.test', place('low', 'low')],
    ['low2@ida.test', place('mid', 'low')],
    // У лида и почасовщика размещение могло остаться — их всё равно нет
    ['lead@ida.test', place('high', 'high')],
    ['hourly@ida.test', place('low', 'low')],
    ['comm@ida.test', place('mid', 'mid')],
    ['gone@ida.test', place('mid', 'mid')],
  ]);
  const nb = nineBoxSalary(ppl, placements, AT);
  const cell = (pot: Level3, perf: Level3) => nb.cells.find((c) => c.potential === pot && c.performance === perf)!;

  it('9 клеток: потенциал сверху вниз, производительность слева направо', () => {
    expect(nb.cells.map((c) => `${c.potential}_${c.performance}`)).toEqual([
      'high_low', 'high_mid', 'high_high', 'mid_low', 'mid_mid', 'mid_high', 'low_low', 'low_mid', 'low_high',
    ]);
    expect(cell('high', 'high').title).toBe('Звёзды');
  });

  it('лиды, почасовщики, билд без грейдов и ушедшие — мимо; без размещения — отдельно', () => {
    expect(nb.placed).toBe(7);
    expect(nb.unplaced).toBe(1);
    expect(nb.unplacedPeople.map((x) => x.key)).toEqual(['new']);
    expect(nb.unplacedPeople[0].levelLabel).toBe('Без грейда');
    const all = nb.cells.flatMap((c) => c.people.map((x) => x.key));
    expect(all).not.toContain('lead');
    expect(all).not.toContain('hourly');
    expect(all).not.toContain('comm');
    expect(all).not.toContain('gone');
  });

  it('статистика клетки: без ставки — в count, но не в медиане; люди — по ставке', () => {
    expect(cell('mid', 'mid')).toMatchObject({ count: 3, paidCount: 2, median: 125 * K, mean: 125 * K, min: 120 * K, max: 130 * K });
    expect(cell('mid', 'mid').people.map((x) => x.key)).toEqual(['core2', 'core1', 'core3']);
  });

  it('средний уровень: одинаковый — без «≈», разный — с «≈»; стардиз — ступень над синьором', () => {
    expect(cell('mid', 'low').avgLevelLabel).toBe('Джун+');
    // Мидл, Мидл+, Мидл → 3,33 → Мидл; «≈» — через неразрывный пробел
    expect(cell('mid', 'mid').avgLevelLabel).toBe('≈\u00A0Мидл');
    // Синьор и стардиз → 5,5 → стардиз
    expect(cell('high', 'high').avgLevelLabel).toBe('≈\u00A0Стардиз');
    expect(avgLevelLabel(['middle', 'middle_plus'])).toBe('≈\u00A0Мидл+');
    expect(avgLevelLabel([null])).toBeNull();
  });

  it('пустая клетка', () => {
    expect(cell('low', 'high')).toMatchObject({ count: 0, paidCount: 0, median: null, mean: null, min: null, max: null, avgLevelLabel: null, people: [] });
  });

  it('вывод: ставки следуют производительности, самая высокая медиана — «Звёзды»', () => {
    const x = yearInsights(pm(), prevPm(), { nineBox: nb, complete: false }).find((y) => y.key === 'nineBox')!;
    expect(x).toMatchObject({ tone: 'good', title: 'Ставки следуют производительности', metricKeys: [] });
    expect(x.text).toBe(
      'Медианная ставка при высокой производительности — на 180% выше, чем при низкой (2 и 2 человека, средний уровень — ≈\u00A0Стардиз и ≈\u00A0Джун+). ' +
        'Самая высокая медиана — в клетке «Звёзды»: высокий потенциал, высокая производительность.',
    );
  });

  it('вывод — только когда есть с чем сравнить; всего не больше 6', () => {
    const one: NineBoxSalary = nineBoxSalary(ppl, new Map([['star1@ida.test', place('high', 'high')]]), AT);
    expect(yearInsights(pm(), prevPm(), { nineBox: one }).some((y) => y.key === 'nineBox')).toBe(false);
    const full = yearInsights(pm({ turnover: 25 }), prevPm(), { nineBox: nb });
    expect(full).toHaveLength(MAX_INSIGHTS);
    expect(full.at(-1)!.key).toBe('nineBox');
  });

  it('ставки заметно ниже у высокой производительности — тревожный вывод', () => {
    const rev = new Map([
      ['star1@ida.test', place('high', 'low')],
      ['star2@ida.test', place('high', 'low')],
      ['low1@ida.test', place('low', 'high')],
      ['low2@ida.test', place('mid', 'high')],
    ]);
    const x = yearInsights(pm(), prevPm(), { nineBox: nineBoxSalary(ppl, rev, AT) })[0];
    expect(x).toMatchObject({ key: 'nineBox', tone: 'bad', title: 'Ставки не следуют производительности' });
  });

  describe('сила разницы медиан по производительности', () => {
    // Средний потенциал: двое при низкой производительности по 100 тыс., двое при высокой — по high
    const pair = (high: number) => {
      const people = [
        person({ key: 'l1', level: 'middle', salary: 100 * K }),
        person({ key: 'l2', level: 'middle', salary: 100 * K }),
        person({ key: 'h1', level: 'middle', salary: high }),
        person({ key: 'h2', level: 'middle', salary: high }),
      ];
      const pl = new Map([
        ['l1@ida.test', place('mid', 'low')],
        ['l2@ida.test', place('mid', 'low')],
        ['h1@ida.test', place('mid', 'high')],
        ['h2@ida.test', place('mid', 'high')],
      ]);
      return yearInsights(pm(), prevPm(), { nineBox: nineBoxSalary(people, pl, AT) }).find((y) => y.key === 'nineBox')!;
    };

    it(`меньше ${FLAT_PCT}% — «не зависят», без оценки`, () => {
      expect(pair(102 * K)).toMatchObject({ tone: 'neutral', title: 'Ставки не зависят от производительности' });
    });

    it(`от ${FLAT_PCT}% до ${NINE_BOX_STRONG_PCT}% — «немного выше», без оценки`, () => {
      const x = pair(108.3 * K);
      expect(x).toMatchObject({ tone: 'neutral', title: 'Ставки немного выше при высокой производительности' });
      expect(x.text).toMatch(/^Медианная ставка при высокой производительности — на 8,3% выше, чем при низкой/);
      // Чуть ниже порога — всё ещё «немного»
      expect(pair(114.9 * K)).toMatchObject({ tone: 'neutral', title: 'Ставки немного выше при высокой производительности' });
      // Немного ниже у высокой — тоже без оценки
      expect(pair(92 * K)).toMatchObject({ tone: 'neutral', title: 'Ставки немного ниже при высокой производительности' });
    });

    it(`от ${NINE_BOX_STRONG_PCT}% — «следуют», хороший знак`, () => {
      expect(pair(115 * K)).toMatchObject({ tone: 'good', title: 'Ставки следуют производительности' });
      expect(pair(130 * K)).toMatchObject({ tone: 'good', title: 'Ставки следуют производительности' });
    });
  });
});
