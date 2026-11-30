import { describe, expect, it, vi } from 'vitest';

// В тесте базы нет: lib/primaryAdmin тянет клиент Prisma
vi.mock('../db', () => ({ prisma: {} }));

import { isActingPrimaryAdmin } from '../primaryAdmin';
import {
  DESIGN_ONLY,
  canSeePerson,
  canSetManualGrade,
  isDesign,
  parseProfessionParam,
  professionOf,
  professionsFor,
  visibleUsersWhere,
  withProfessionParam,
  type ProfessionViewer,
} from '../profession';
import { canEditBonuses, canEditPlannedRaise, canViewCompensation } from '../compPermissions';
import { isGradable, isGradingExempt, notGradableError } from '../employment';
import { canImpersonateUser, canIssuePassword, canSwitchToUser } from '../permissions';

// Все люди выдуманы. Зритель — как его собирает сервер (lib/professionAccess):
// seesAllProfessions = isActingPrimaryAdmin(строка БД, сессия).
const OWNER_ID = 1;
const OTHER_ADMIN_ID = 2;
const LEAD_ID = 10;
const STARDIZ_ID = 20;

type Row = { primary: boolean; role: string; active: boolean };
const viewerOf = (row: Row | null, impersonatorId: number | null): NonNullable<ProfessionViewer> => ({
  seesAllProfessions: isActingPrimaryAdmin(row, { impersonatorId }),
});

const OWNER_SELF = viewerOf({ primary: true, role: 'admin', active: true }, null);
// «Войти как»: в сессии — тот, под кем вошли; владелец — в impersonatorId
const OWNER_AS_LEAD = viewerOf({ primary: false, role: 'lead', active: true }, OWNER_ID);
// Даже если в сессии строка главного (возврат ещё не случился) — с impersonatorId прав нет
const OWNER_ROW_IMPERSONATING = viewerOf({ primary: true, role: 'admin', active: true }, OTHER_ADMIN_ID);
const OTHER_ADMIN = viewerOf({ primary: false, role: 'admin', active: true }, null);
const LEAD = viewerOf({ primary: false, role: 'lead', active: true }, null);
const STARDIZ = viewerOf({ primary: false, role: 'stardiz', active: true }, null);
const DESIGNER = viewerOf({ primary: false, role: 'designer', active: true }, null);
const INACTIVE_OWNER = viewerOf({ primary: true, role: 'admin', active: false }, null);

const designer = { id: 100, profession: 'design', leadId: LEAD_ID, stardizId: STARDIZ_ID };
const analyst = { id: 200, profession: 'analytics', leadId: null, stardizId: null };
const researcher = { id: 201, profession: 'research', leadId: null, stardizId: null };

describe('canSeePerson и prisma-фильтр под зрителя', () => {
  it('владелец, вошедший сам, видит всех', () => {
    expect(OWNER_SELF.seesAllProfessions).toBe(true);
    for (const p of [designer, analyst, researcher]) expect(canSeePerson(OWNER_SELF, p)).toBe(true);
    expect(visibleUsersWhere(OWNER_SELF)).toEqual({});
    expect(professionsFor(OWNER_SELF)).toEqual(['design', 'analytics', 'research']);
  });

  it('владелец через «Войти как» — только дизайн', () => {
    for (const v of [OWNER_AS_LEAD, OWNER_ROW_IMPERSONATING]) {
      expect(canSeePerson(v, designer)).toBe(true);
      expect(canSeePerson(v, analyst)).toBe(false);
      expect(canSeePerson(v, researcher)).toBe(false);
      expect(visibleUsersWhere(v)).toEqual({ profession: 'design' });
      expect(professionsFor(v)).toEqual(['design']);
    }
  });

  it('другой админ — только дизайн', () => {
    expect(canSeePerson(OTHER_ADMIN, designer)).toBe(true);
    expect(canSeePerson(OTHER_ADMIN, analyst)).toBe(false);
    expect(visibleUsersWhere(OTHER_ADMIN)).toEqual(DESIGN_ONLY);
  });

  it('лид, стардиз, дизайнер — как раньше, и только дизайн', () => {
    for (const v of [LEAD, STARDIZ, DESIGNER]) {
      expect(canSeePerson(v, designer)).toBe(true);
      expect(canSeePerson(v, analyst)).toBe(false);
      expect(canSeePerson(v, researcher)).toBe(false);
      expect(visibleUsersWhere(v)).toEqual({ profession: 'design' });
    }
  });

  it('неактивный главный админ и пустой зритель — только дизайн', () => {
    expect(INACTIVE_OWNER.seesAllProfessions).toBe(false);
    expect(canSeePerson(null, analyst)).toBe(false);
    expect(canSeePerson(null, designer)).toBe(true);
    expect(visibleUsersWhere(null)).toEqual(DESIGN_ONLY);
  });

  it('профессия обязана быть в выборке: нет её или незнакомая — не дизайн', () => {
    expect(isDesign({})).toBe(false);
    expect(isDesign({ profession: null })).toBe(false);
    expect(isDesign({ profession: 'marketing' })).toBe(false);
    expect(canSeePerson(OTHER_ADMIN, {})).toBe(false);
    expect(professionOf({ profession: 'marketing' })).toBeNull();
    expect(professionOf({ profession: 'research' })).toBe('research');
  });

  it('фильтр — копия: правка результата не портит DESIGN_ONLY', () => {
    const w = visibleUsersWhere(LEAD) as Record<string, unknown>;
    w.profession = 'analytics';
    expect(DESIGN_ONLY).toEqual({ profession: 'design' });
  });
});

describe('ставки людей не из дизайна (canViewCompensation)', () => {
  const me = (id: number, role: string, v: NonNullable<ProfessionViewer>) => ({ id, role, ...v });

  it('владелец сам — видит, планирует пересмотр и вносит премии', () => {
    const owner = me(OWNER_ID, 'admin', OWNER_SELF);
    expect(canViewCompensation(owner, analyst)).toBe(true);
    expect(canEditPlannedRaise(owner, researcher)).toBe(true);
    expect(canEditBonuses(owner, analyst)).toBe(true);
  });

  it('владелец через «Войти как», другой админ — нет', () => {
    for (const m of [me(OWNER_ID, 'admin', OWNER_ROW_IMPERSONATING), me(OTHER_ADMIN_ID, 'admin', OTHER_ADMIN)]) {
      expect(canViewCompensation(m, analyst)).toBe(false);
      expect(canEditPlannedRaise(m, analyst)).toBe(false);
      expect(canEditBonuses(m, analyst)).toBe(false);
      // Дизайн — как раньше: админ видит всех
      expect(canViewCompensation(m, designer)).toBe(true);
    }
  });

  it('лид — только своих и только в дизайне', () => {
    const lead = me(LEAD_ID, 'lead', LEAD);
    expect(canViewCompensation(lead, designer)).toBe(true);
    expect(canViewCompensation(lead, { ...analyst, leadId: LEAD_ID })).toBe(false);
    expect(canViewCompensation(lead, { ...researcher, leadId: LEAD_ID })).toBe(false);
  });

  it('стардиз и дизайнер — ничего, как раньше', () => {
    expect(canViewCompensation(me(STARDIZ_ID, 'stardiz', STARDIZ), analyst)).toBe(false);
    expect(canViewCompensation(me(300, 'designer', DESIGNER), analyst)).toBe(false);
  });

  it('без профессии в строке — не дизайн: админу не открывается', () => {
    const noProfession = { id: 5, leadId: null, profession: undefined };
    expect(canViewCompensation({ id: OTHER_ADMIN_ID, role: 'admin' }, noProfession)).toBe(false);
  });
});

describe('грейдов у людей не из дизайна нет', () => {
  const base = { role: 'designer', active: true, employmentType: 'staff', build: { code: 'navigator' } };
  it('не грейдируются и вне талантов', () => {
    expect(isGradable({ ...base, profession: 'design' })).toBe(true);
    expect(isGradable({ ...base, profession: 'analytics' })).toBe(false);
    expect(isGradingExempt({ ...base, profession: 'research' })).toBe(true);
    expect(notGradableError({ ...base, profession: 'analytics' })).toBe('Не из дизайна — грейдов нет');
  });
  it('ни пароля, ни «Войти как» — даже владельцу', () => {
    const owner = { id: OWNER_ID, role: 'admin' };
    const target = { id: 200, role: 'designer', active: true, leadId: null, stardizId: null };
    expect(canIssuePassword(owner, { ...target, profession: 'analytics' })).toBe(false);
    expect(canImpersonateUser(owner, { ...target, profession: 'research' })).toBe(false);
    expect(canSwitchToUser({ impersonatorId: null }, { ...owner, active: true }, { ...target, profession: 'analytics' })).toBe(false);
    // Дизайнер — как раньше
    expect(canImpersonateUser(owner, { ...target, profession: 'design' })).toBe(true);
  });
  it('уровень вручную ставит только владелец сам и только не дизайну', () => {
    expect(canSetManualGrade(OWNER_SELF, analyst)).toBe(true);
    expect(canSetManualGrade(OWNER_SELF, designer)).toBe(false);
    expect(canSetManualGrade(OWNER_ROW_IMPERSONATING, analyst)).toBe(false);
    expect(canSetManualGrade(OTHER_ADMIN, analyst)).toBe(false);
    expect(canSetManualGrade(OWNER_SELF, { profession: 'marketing' })).toBe(false);
  });
});

describe('?prof= в адресе', () => {
  it('только профессии не из дизайна; дизайн — без параметра', () => {
    expect(parseProfessionParam('analytics')).toBe('analytics');
    expect(parseProfessionParam('research')).toBe('research');
    expect(parseProfessionParam('design')).toBeNull();
    expect(parseProfessionParam('Analytics')).toBeNull();
    expect(parseProfessionParam(null)).toBeNull();
  });
  it('ставит и убирает параметр, остальное не трогает', () => {
    expect(withProfessionParam('/admin/users?person=5#x', 'analytics')).toBe('/admin/users?person=5&prof=analytics#x');
    expect(withProfessionParam('/admin/users?prof=research&person=5', 'design')).toBe('/admin/users?person=5');
    expect(withProfessionParam('/admin/economics', null)).toBe('/admin/economics');
  });
});
