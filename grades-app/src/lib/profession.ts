// Профессии в Грейдах (0.85.0, решения владельца 30.11.2026). Чистый модуль:
// его берут и сервер, и клиент, и тесты — без БД и node-модулей.
//
// До 0.85.0 всё было про дизайн. Добавились аналитика (бизнес- и системные
// аналитики вместе) и исследования. Правила:
//   • людей не из дизайна видит только владелец — главный админ
//     (lib/primaryAdmin), вошедший сам. Для всех остальных — другие админы,
//     лиды, стардизы, дизайнеры и сам владелец в режиме «Войти как» — этих
//     людей нет нигде: ни в списках и счётчиках, ни в поиске, «Действиях»,
//     комментариях, API (по id — 404) и ставках. Правило то же, что у
//     подмены ставки (seesActual в lib/salaryOverride), только про людей;
//   • грейдов у них нет: матрицы, оценок, самооценки, XP, перформанса,
//     9-Box, ИПР, плана грейдирования, 360-опроса. Уровень ставит владелец
//     вручную (User.manualGrade) по шкале дизайнеров — GRADE_CODES;
//   • дизайнерские виды (лидерборд, канбан, 9-Box, перформанс, оценки,
//     портреты) берут строго дизайн — DESIGN_ONLY — даже у владельца.
//
// Где что применять:
//   • дизайнерский вид или API про грейды → DESIGN_ONLY в where запроса;
//   • место, где человек виден владельцу («Команда» по профессиям, поп-ап,
//     ставки, «Действия», аватар) → visibleUsersWhere(viewer) / canSeePerson.
// Зрителя (seesAllProfessions) считает сервер: lib/professionAccess.

import { GRADE_CODES, gradeName, type GradeCode } from './types';

export const PROFESSIONS = ['design', 'analytics', 'research'] as const;
export type Profession = (typeof PROFESSIONS)[number];

/** Профессии, которых нет в дизайнерских видах: их видит только владелец. */
export type OtherProfession = Exclude<Profession, 'design'>;
export const OTHER_PROFESSIONS: readonly OtherProfession[] = ['analytics', 'research'];

export const DESIGN: Profession = 'design';

/** Подписи вкладок и строк: «Дизайн», «Аналитика», «Исследования». */
export const PROFESSION_LABELS: Readonly<Record<Profession, string>> = {
  design: 'Дизайн',
  analytics: 'Аналитика',
  research: 'Исследования',
};

export function isProfession(v: unknown): v is Profession {
  return typeof v === 'string' && (PROFESSIONS as readonly string[]).includes(v);
}

/**
 * Профессия строки из БД. Пусто или незнакомое значение — не дизайн
 * (`null`): безопаснее спрятать, чем показать в дизайнерском виде. В БД
 * у колонки дефолт 'design', так что пусто бывает только в данных тестов.
 */
export function professionOf(p: { profession?: string | null }): Profession | null {
  return isProfession(p.profession) ? p.profession : null;
}

/** Человек из дизайна. Профессия обязана быть в выборке — иначе не дизайн. */
export function isDesign(p: { profession?: string | null }): boolean {
  return p.profession === DESIGN;
}

// ── Зритель ─────────────────────────────────────────────────────────────

/**
 * Кто смотрит: seesAllProfessions — владелец (главный админ), вошедший сам.
 * Считает сервер (lib/professionAccess → isActingPrimaryAdmin); нет зрителя
 * или флага — видит только дизайн.
 */
export type ProfessionViewer = { seesAllProfessions: boolean } | null;

export function seesAllProfessions(viewer: ProfessionViewer | { seesAllProfessions?: boolean }): boolean {
  return viewer?.seesAllProfessions === true;
}

/**
 * Видит ли зритель человека с точки зрения профессии. Остальные правила
 * (лид — своих, стардиз — подопечных) — поверх, как раньше.
 */
export function canSeePerson(
  viewer: ProfessionViewer | { seesAllProfessions?: boolean },
  person: { profession?: string | null },
): boolean {
  return isDesign(person) || seesAllProfessions(viewer);
}

/** Prisma-фильтр дизайнерских видов: строго дизайн, у любого зрителя. */
export const DESIGN_ONLY = { profession: DESIGN } as const;

/**
 * Prisma-фильтр людей под зрителя: владелец — все, остальные — дизайн.
 * Подмешивать в where любого запроса к users, который отдаёт людей наружу.
 */
export function visibleUsersWhere(
  viewer: ProfessionViewer | { seesAllProfessions?: boolean },
): { profession?: typeof DESIGN } {
  return seesAllProfessions(viewer) ? {} : { ...DESIGN_ONLY };
}

/** Профессии, которые зритель может выбрать во вкладках «Команды» и «Экономики». */
export function professionsFor(viewer: ProfessionViewer | { seesAllProfessions?: boolean }): Profession[] {
  return seesAllProfessions(viewer) ? [...PROFESSIONS] : [DESIGN];
}

// ── Параметр адреса ?prof= ──────────────────────────────────────────────

/**
 * Вкладка профессии в адресе «Команды» и «Экономики»: ?prof=analytics.
 * Дизайн — без параметра. Параметр — часть места комментария к интерфейсу
 * (lib/uiCommentsShared): замечание на вкладке аналитики видит только
 * владелец.
 */
export const PROFESSION_PARAM = 'prof';
export const PROFESSION_PARAM_RE = /^(?:analytics|research)$/;

/** Значение ?prof= → профессия не из дизайна; иначе null (дизайн). */
export function parseProfessionParam(raw: string | null | undefined): OtherProfession | null {
  return raw && PROFESSION_PARAM_RE.test(raw) ? (raw as OtherProfession) : null;
}

/** Тот же адрес с ?prof= (null или дизайн — без параметра). */
export function withProfessionParam(href: string, p: Profession | null): string {
  const url = new URL(href, 'http://local');
  if (!p || p === DESIGN) url.searchParams.delete(PROFESSION_PARAM);
  else url.searchParams.set(PROFESSION_PARAM, p);
  return `${url.pathname}${url.search}${url.hash}`;
}

// ── Уровень вручную ─────────────────────────────────────────────────────

/** Ступени ручного уровня — шкала дизайнеров, снизу вверх. */
export const MANUAL_GRADE_CODES: readonly GradeCode[] = GRADE_CODES;

export function isManualGrade(v: unknown): v is GradeCode {
  return typeof v === 'string' && (MANUAL_GRADE_CODES as readonly string[]).includes(v);
}

/** Подпись уровня: «Мидл»; нет уровня — null. Незнакомый код — как есть. */
export function manualGradeLabel(code: string | null | undefined): string | null {
  return code ? gradeName(code) : null;
}

/**
 * Ставить уровень вручную — только владелец, вошедший сам, и только людям
 * не из дизайна: у дизайнеров грейд считает оценка.
 */
export function canSetManualGrade(
  viewer: ProfessionViewer | { seesAllProfessions?: boolean },
  person: { profession?: string | null },
): boolean {
  return seesAllProfessions(viewer) && !isDesign(person) && professionOf(person) !== null;
}
