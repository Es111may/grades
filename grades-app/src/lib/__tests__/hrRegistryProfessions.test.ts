import { describe, expect, it } from 'vitest';
import {
  HR_PROFESSION_CONTOURS,
  isProfessionContour,
  normalizeHrDate,
  planRegistrySync,
  professionForPosition,
  professionPositionIds,
  registryPositionIds,
  specialtyForPosition,
  type GradesUser,
  type HrPerson,
  type HrProfessionContours,
} from '../hrRegistry';

// Сверка состава для аналитики и исследований (0.85.0). Все люди и адреса
// выдуманы. Позиции — выдуманные номера 101–103 через professionContours:
// правила не зависят от того, какие номера в справочнике сейчас.
const TODAY = '2026-11-30';

const FAKE: HrProfessionContours = {
  analytics: { positions: { 101: 'Аналитик А' }, excludeLite: false },
  research: { positions: { 102: 'Исследователь И', 103: 'Веб-аналитик В' }, excludeLite: true },
};

const hrRow = (over: Partial<HrPerson> & { id: string; email: string | null }): HrPerson => {
  const dismissed = normalizeHrDate(over.dismissedAt);
  return {
    firstNameRu: 'Тест',
    lastNameRu: `Тестов${over.id.replace(/\W/g, '')}`,
    firstName: 'Test',
    lastName: `Testov-${over.id}`,
    positionId: 101,
    department: 'Improve',
    hiredAt: '2024-03-01',
    dismissedAt: '1970-01-01',
    isArchive: dismissed && dismissed <= TODAY ? 1 : 0,
    isHourly: 0,
    ...over,
  };
};

const user = (over: Partial<GradesUser> & { id: number; email: string }): GradesUser => ({
  fullName: 'Кто-то Другой',
  active: true,
  role: 'designer',
  profession: 'design',
  specialty: null,
  employmentType: 'staff',
  hiredAt: '2023-03-01T00:00:00.000Z',
  dismissedAt: null,
  ...over,
});

const plan = (hr: HrPerson[], users: GradesUser[] = [], excluded: string[] = []) =>
  planRegistrySync({ hr, users, excluded, options: { today: TODAY, professionContours: FAKE } });

describe('карта «позиция HR → профессия»', () => {
  it('настоящая карта: аналитика — 7, исследования — 10 и 22; Lite не исключаем', () => {
    expect(Object.keys(HR_PROFESSION_CONTOURS.analytics.positions).map(Number)).toEqual([7]);
    expect(Object.keys(HR_PROFESSION_CONTOURS.research.positions).map(Number).sort((a, b) => a - b)).toEqual([10, 22]);
    expect(HR_PROFESSION_CONTOURS.analytics.excludeLite).toBe(false);
    expect(HR_PROFESSION_CONTOURS.research.excludeLite).toBe(false);
    expect(specialtyForPosition(7)).toBe('Бизнес-аналитик');
    expect(specialtyForPosition('10')).toBe('Исследователь');
    expect(specialtyForPosition(22)).toBe('Веб-аналитик');
    expect(professionForPosition(22)).toBe('research');
  });

  it('позиция → профессия и должность; дизайн — 9 и 20, 29 — ничья', () => {
    expect(professionForPosition(9, FAKE)).toBe('design');
    expect(professionForPosition('20', FAKE)).toBe('design');
    expect(professionForPosition(101, FAKE)).toBe('analytics');
    expect(professionForPosition('103', FAKE)).toBe('research');
    expect(professionForPosition(29, FAKE)).toBeNull();
    expect(professionForPosition(4, FAKE)).toBeNull();
    expect(professionForPosition(null, FAKE)).toBeNull();
    expect(specialtyForPosition(103, FAKE)).toBe('Веб-аналитик В');
    expect(specialtyForPosition(9, FAKE)).toBeNull();
  });

  it('охват сверки и слепка — дизайн, 29 и позиции профессий, по возрастанию', () => {
    expect(professionPositionIds(FAKE).sort((a, b) => a - b)).toEqual([101, 102, 103]);
    expect(registryPositionIds(FAKE)).toEqual([9, 20, 29, 101, 102, 103]);
  });

  it('Lite — по правилу контура; у дизайна Lite исключён всегда', () => {
    expect(isProfessionContour({ positionId: 101, department: 'Lite' }, 'analytics', FAKE)).toBe(true);
    expect(isProfessionContour({ positionId: 102, department: 'Lite' }, 'research', FAKE)).toBe(false);
    expect(isProfessionContour({ positionId: 102, department: 'Create' }, 'research', FAKE)).toBe(true);
    expect(isProfessionContour({ positionId: 9, department: 'Lite' }, 'design', FAKE)).toBe(false);
    expect(isProfessionContour({ positionId: 101 }, 'research', FAKE)).toBe(false);
  });
});

describe('сверка заводит аналитиков и исследователей', () => {
  it('работающего — активным, ушедшего с 2025 — неактивным; профессия и должность по позиции, роль designer', () => {
    const p = plan([
      hrRow({ id: 'a1', email: 'analyst@example.test', positionId: 101, department: 'improve' }),
      hrRow({ id: 'r1', email: 'gone.res@example.test', positionId: 103, dismissedAt: '2025-06-30' }),
    ]);
    expect(p.create).toHaveLength(2);
    const [analyst, gone] = [...p.create].sort((a, b) => a.email.localeCompare(b.email));
    expect(analyst).toMatchObject({
      email: 'analyst@example.test',
      active: true,
      role: 'designer',
      profession: 'analytics',
      specialty: 'Аналитик А',
      // Отдел — через команду HR, как у дизайнеров; билда нет
      department: 'Импрув',
      buildCode: null,
    });
    expect(gone).toMatchObject({
      email: 'gone.res@example.test',
      active: false,
      profession: 'research',
      specialty: 'Веб-аналитик В',
      dismissedAt: '2025-06-30',
    });
  });

  it('ушедших раньше 2025 и без даты — не заводим, как дизайнеров', () => {
    const p = plan([
      hrRow({ id: 'a2', email: 'old@example.test', dismissedAt: '2024-05-01' }),
      hrRow({ id: 'a3', email: 'undated@example.test', isArchive: 1 }),
    ]);
    expect(p.create).toEqual([]);
    expect(p.skipDepartedBefore.map((x) => x.email)).toEqual(['old@example.test']);
    expect(p.skipDepartedUndated.map((x) => x.email)).toEqual(['undated@example.test']);
  });

  it('декрет и исключённые почты — как у дизайнеров', () => {
    const p = plan(
      [
        hrRow({ id: 'a4', email: 'leave@example.test', maternityLeave: 1 }),
        hrRow({ id: 'a5', email: 'excluded@example.test' }),
      ],
      [],
      ['excluded@example.test'],
    );
    expect(p.create).toEqual([]);
    expect(p.onMaternity.map((x) => x.email)).toEqual(['leave@example.test']);
    expect(p.skipExcluded.map((x) => x.email)).toEqual(['excluded@example.test']);
  });

  it('Lite: у профессии с excludeLite: false — заводим, с true — нет; дизайн в Lite — нет', () => {
    const p = plan([
      hrRow({ id: 'a6', email: 'lite.analyst@example.test', positionId: 101, department: 'Lite' }),
      hrRow({ id: 'r2', email: 'lite.res@example.test', positionId: 102, department: 'Lite' }),
      hrRow({ id: 'd1', email: 'lite.designer@example.test', positionId: 9, department: 'Lite' }),
    ]);
    expect(p.create.map((c) => c.email)).toEqual(['lite.analyst@example.test']);
    expect(p.create[0].department).toBe('Lite');
    expect(p.stats.skippedLite).toBe(2);
  });

  it('дубль по имени — «Похоже, уже есть», не создаём', () => {
    const p = plan(
      [hrRow({ id: 'a7', email: 'new.mail@example.test', firstNameRu: 'Анна', lastNameRu: 'Пробная' })],
      [user({ id: 50, email: 'old.mail@example.test', fullName: 'Анна Пробная', profession: 'analytics' })],
    );
    expect(p.create).toEqual([]);
    expect(p.conflicts).toContainEqual(
      expect.objectContaining({ kind: 'name_matches_user', hrId: 'a7', userId: 50 }),
    );
  });

  it('дубль по фамилии и дате найма — тоже «Похоже, уже есть»', () => {
    const p = plan(
      [hrRow({ id: 'a8', email: 'x@example.test', firstNameRu: 'Владимир', lastNameRu: 'Образцов', hiredAt: '2024-03-01' })],
      [user({ id: 51, email: 'y@example.test', fullName: 'Вова Образцов', hiredAt: '2024-03-01T00:00:00.000Z' })],
    );
    expect(p.create).toEqual([]);
    expect(p.conflicts).toContainEqual(
      expect.objectContaining({ kind: 'name_matches_user', userId: 51, bySurnameAndHire: true }),
    );
  });

  it('ушёл по HR (архив) — деактивируем, как дизайнера', () => {
    const p = plan(
      [hrRow({ id: 'a9', email: 'left@example.test', dismissedAt: '2026-10-15' })],
      [user({ id: 52, email: 'left@example.test', fullName: 'Ушедший Аналитик', profession: 'analytics' })],
    );
    expect(p.deactivate).toEqual([
      expect.objectContaining({ userId: 52, dismissedAt: '2026-10-15' }),
    ]);
  });

  it('вернувшийся (не в архиве, дата в прошлом) — «Проверьте вручную», не заводим', () => {
    const p = plan([hrRow({ id: 'a10', email: 'back@example.test', dismissedAt: '2026-01-10', isArchive: 0 })]);
    expect(p.create).toEqual([]);
    expect(p.manualCheck).toEqual([expect.objectContaining({ email: 'back@example.test', reason: 'returned' })]);
  });
});

describe('существующих людей профессия не меняется', () => {
  it('дизайнер в Грейдах на позиции аналитики в HR — остаётся как есть, должность не ставим', () => {
    const p = plan(
      [hrRow({ id: 'a11', email: 'moved@example.test', positionId: 101 })],
      [user({ id: 60, email: 'moved@example.test', fullName: 'Тест Тестовa11', profession: 'design' })],
    );
    expect(p.create).toEqual([]);
    expect(p.update).toEqual([]);
    expect(p.stats.matched).toBe(1);
  });

  it('новых дизайнеров заводим как раньше — профессия «дизайн», без должности', () => {
    const p = plan([hrRow({ id: 'd2', email: 'designer@example.test', positionId: 9, department: 'create' })]);
    expect(p.create).toEqual([
      expect.objectContaining({
        profession: 'design',
        specialty: null,
        role: 'designer',
        department: 'Криэйт',
        buildCode: 'visioner',
      }),
    ]);
  });

  it('пустую должность человека не из дизайна дозаполняем, заполненную — нет', () => {
    const p = plan(
      [
        hrRow({ id: 'a12', email: 'empty@example.test', positionId: 101 }),
        hrRow({ id: 'a13', email: 'filled@example.test', positionId: 101 }),
      ],
      [
        user({ id: 61, email: 'empty@example.test', profession: 'analytics', specialty: null }),
        user({ id: 62, email: 'filled@example.test', profession: 'analytics', specialty: 'Своя метка' }),
      ],
    );
    expect(p.update).toEqual([{ userId: 61, hrId: 'a12', set: { specialty: 'Аналитик А' } }]);
  });

  it('должность другой профессии не ставим: аналитику — не метку исследований', () => {
    const p = plan(
      [hrRow({ id: 'r3', email: 'mixed@example.test', positionId: 102 })],
      [user({ id: 63, email: 'mixed@example.test', profession: 'analytics', specialty: null })],
    );
    expect(p.update).toEqual([]);
  });
});

describe('сопоставление по имени между профессиями (ревью 0.85.0)', () => {
  it('тёзка другой профессии — «Похоже, уже есть» с пометкой, дату не берём', () => {
    const p = plan(
      [hrRow({ id: 'a20', email: 'new@example.test', firstNameRu: 'Олег', lastNameRu: 'Двойнов', hiredAt: '2024-05-01' })],
      // В Грейдах тёзка-дизайнер без даты найма и без своей учётки HR
      [user({ id: 80, email: 'old@example.test', fullName: 'Олег Двойнов', profession: 'design', hiredAt: null })],
    );
    expect(p.create).toEqual([]);
    expect(p.conflicts).toContainEqual(
      expect.objectContaining({ kind: 'name_matches_user', userId: 80, otherProfession: true }),
    );
    expect(p.update).toEqual([]);
  });

  it('та же профессия — как раньше: однозначная пара получает дату найма', () => {
    const p = plan(
      [hrRow({ id: 'a21', email: 'new2@example.test', firstNameRu: 'Олег', lastNameRu: 'Тройнов', hiredAt: '2024-05-01' })],
      [user({ id: 81, email: 'old2@example.test', fullName: 'Олег Тройнов', profession: 'analytics', hiredAt: null })],
    );
    const c = p.conflicts.find((x) => x.kind === 'name_matches_user');
    expect(c).toBeDefined();
    expect(c?.otherProfession).toBeUndefined();
    expect(p.update).toEqual([{ userId: 81, hrId: 'a21', set: { hiredAt: '2024-05-01' }, byName: true }]);
  });

  it('совпали по email, а профессия по HR другая — группа отчёта, ничего не меняем', () => {
    const p = plan(
      [
        hrRow({ id: 'a22', email: 'designer.in.hr.analyst@example.test', positionId: 101 }),
        hrRow({ id: 'd22', email: 'analyst.in.hr.designer@example.test', positionId: 9 }),
        hrRow({ id: 'a23', email: 'same@example.test', positionId: 101 }),
      ],
      [
        user({ id: 90, email: 'designer.in.hr.analyst@example.test', profession: 'design' }),
        user({ id: 91, email: 'analyst.in.hr.designer@example.test', profession: 'analytics', specialty: 'Своя' }),
        user({ id: 92, email: 'same@example.test', profession: 'analytics', specialty: 'Своя' }),
      ],
    );
    expect(p.professionMismatch).toEqual([
      { userId: 90, hrId: 'a22', email: 'designer.in.hr.analyst@example.test', hrProfession: 'analytics', gradesProfession: 'design' },
      { userId: 91, hrId: 'd22', email: 'analyst.in.hr.designer@example.test', hrProfession: 'design', gradesProfession: 'analytics' },
    ]);
    expect(p.create).toEqual([]);
    expect(p.update).toEqual([]);
    expect(p.deactivate).toEqual([]);
  });
});
