import { describe, expect, it, vi } from 'vitest';

// В тесте базы нет: модуль ставок для показа тянет клиент Prisma
vi.mock('../db', () => ({ prisma: {} }));

import { auditVisibilityWhere, canSeeAuditEntry } from '../auditVisibility';
import {
  UI_COMMENT_OWNER_ONLY_PAGES,
  UI_COMMENT_OWNER_PAGES,
  normalizeUiCommentPath,
  uiCommentOwnerOnly,
  uiCommentPageOf,
  uiCommentPathVisible,
  uiCommentVisibilityWhere,
  uiCommentVisible,
} from '../uiCommentsShared';
import { isActingPrimaryAdmin } from '../primaryAdmin';
import { rowSalary, salaryBatchEmails } from '../teamSalary';
import { BANDS_BY_PROFESSION, bandFor, hasBands } from '../salaryBands';
import { buildCompensation } from '../compensation';
import { otherProfessionLockedFields, reassignTargetError } from '../userUpdate';
import { filterProfessionRows, sortProfessionRows, type ProfessionRow } from '../professionTeam';
import type { HrCompensation } from '../hrSalary';

// Места, где люди не из дизайна видны или прячутся (0.85.0). Все люди,
// почты и суммы выдуманы.
const K = 1000;
const OWNER = { id: 1, role: 'admin', seesAllProfessions: true };
const OTHER_ADMIN = { id: 2, role: 'admin', seesAllProfessions: false };
const LEAD = { id: 10, role: 'lead' };
const HIDDEN = [200, 201];

describe('«Действия»: записи о людях не из дизайна — только владельцу', () => {
  const level = { action: 'manual_grade_changed', targetType: 'user', targetId: 200 };
  const imported = { action: 'user_imported_from_hr', targetType: 'user', targetId: 201 };
  const designer = { action: 'grading_date_set', targetType: 'user', targetId: 100 };
  const settings = { action: 'settings_updated', targetType: 'settings', targetId: null };

  it('владельцу список скрытых пуст — видит всё', () => {
    expect(canSeeAuditEntry(OWNER, level, [], [])).toBe(true);
    expect(auditVisibilityWhere(OWNER, [], [])).toEqual({});
  });

  it('другой админ и лид — без записей о скрытых людях', () => {
    for (const v of [OTHER_ADMIN, LEAD]) {
      expect(canSeeAuditEntry(v, level, [], HIDDEN)).toBe(false);
      expect(canSeeAuditEntry(v, imported, [], HIDDEN)).toBe(false);
      expect(canSeeAuditEntry(v, designer, [], HIDDEN)).toBe(true);
      // Настройки «Экономики» — только владельцу (решение владельца 07.12.2026)
      expect(canSeeAuditEntry(v, settings, [], HIDDEN)).toBe(false);
    }
    expect(canSeeAuditEntry(OWNER, settings, [], [])).toBe(true);
  });

  it('условие Prisma — без NOT поверх IN: записи без цели не теряются', () => {
    const hidden = {
      OR: [{ targetType: { not: 'user' } }, { targetId: null }, { targetId: { notIn: HIDDEN } }],
    };
    expect(auditVisibilityWhere(OTHER_ADMIN, [], HIDDEN)).toEqual({
      AND: [{ action: { not: 'settings_updated' } }, hidden],
    });
    expect((auditVisibilityWhere(LEAD, [], HIDDEN) as { AND: unknown[] }).AND).toContainEqual(hidden);
  });
});

describe('комментарии к интерфейсу: вкладки профессий и поп-апы скрытых людей', () => {
  const owner = { seesAllProfessions: true };
  const other = { seesAllProfessions: false };

  it('?prof= — часть места: отдельная страница, поп-ап — внутри неё', () => {
    expect(normalizeUiCommentPath('/admin/users?person=7&prof=analytics&view=x')).toBe(
      '/admin/users?prof=analytics&person=7',
    );
    expect(uiCommentPageOf('/admin/users?prof=analytics&person=7')).toBe('/admin/users?prof=analytics');
    expect(normalizeUiCommentPath('/admin/economics?prof=research')).toBe('/admin/economics?prof=research');
    expect(normalizeUiCommentPath('/admin/economics?prof=design')).toBe('/admin/economics');
  });

  it('владелец видит всё; остальные — не видят вкладки и поп-апы скрытых', () => {
    for (const path of ['/admin/users?prof=analytics', '/admin/users?prof=research&person=7', '/admin/economics?prof=analytics']) {
      expect(uiCommentPathVisible(path, owner, HIDDEN)).toBe(true);
      expect(uiCommentPathVisible(path, other, HIDDEN)).toBe(false);
    }
    expect(uiCommentPathVisible('/admin/users?person=200', other, HIDDEN)).toBe(false);
    expect(uiCommentPathVisible('/lead/portrait?id=201', other, HIDDEN)).toBe(false);
    expect(uiCommentPathVisible('/admin/users?person=100', other, HIDDEN)).toBe(true);
    expect(uiCommentPathVisible('/admin/users', other, HIDDEN)).toBe(true);
  });
});

describe('«Команда»: ставки людей не из дизайна', () => {
  const comp = (to: number): HrCompensation => ({
    hr: { salary: to, hiredAt: '2024-02-01', dismissedAt: null },
    log: [{ date: '2024-02-01', from: 0, to }],
  });
  const analyst = {
    id: 200,
    email: 'analyst@example.test',
    role: 'designer',
    active: true,
    leadId: LEAD.id,
    employmentType: 'staff',
    profession: 'analytics',
  };
  const batch = new Map([[analyst.email, comp(150 * K)]]);
  const ctx = { grade: 'senior', today: '2026-11-30' };

  it('батч и ставка — только владельцу, даже «свой» лид не получает', () => {
    expect(salaryBatchEmails(OWNER, [analyst])).toEqual([analyst.email]);
    expect(salaryBatchEmails(OTHER_ADMIN, [analyst])).toEqual([]);
    expect(salaryBatchEmails(LEAD, [analyst])).toEqual([]);
    expect(rowSalary(OWNER, analyst, batch, ctx)).toBe(150 * K);
    expect(rowSalary(OTHER_ADMIN, analyst, batch, ctx)).toBeUndefined();
    expect(rowSalary(LEAD, analyst, batch, ctx)).toBeUndefined();
  });
});

describe('вилки в разрезе профессии', () => {
  it('у дизайна — прежние, у аналитики и исследований пока нет', () => {
    expect(hasBands('design')).toBe(true);
    expect(hasBands('analytics')).toBe(false);
    expect(hasBands('research')).toBe(false);
    expect(bandFor({ role: 'designer', grade: 'middle' })).toEqual({ min: 100 * K, max: 120 * K });
    expect(bandFor({ role: 'designer', grade: 'middle', profession: 'analytics' })).toBeNull();
    expect(bandFor({ role: 'lead', grade: null, profession: 'research' })).toBeNull();
    expect(bandFor({ role: 'designer', grade: 'middle', profession: null })).toBeNull();
    expect(Object.keys(BANDS_BY_PROFESSION).sort()).toEqual(['analytics', 'design', 'research']);
  });

  it('поп-ап «Зарплата» без вилки — ставка и история есть, чипа вилки нет', () => {
    const v = buildCompensation({
      hr: { salary: 150 * K, hiredAt: '2024-02-01', dismissedAt: null },
      log: [
        { date: '2024-02-01', from: 0, to: 120 * K },
        { date: '2025-06-01', from: 120 * K, to: 150 * K },
      ],
      bonuses: [],
      role: 'designer',
      grade: 'senior',
      profession: 'analytics',
      activeInGrades: true,
      today: '2026-11-30',
    });
    expect(v.state).toBe('ok');
    if (v.state !== 'ok') return;
    expect(v.current).toBe(150 * K);
    expect(v.band).toBeNull();
    expect(v.events.map((e) => e.kind)).toEqual(['raise', 'hire']);
  });
});

describe('карточка не из дизайна: поля дизайна не правятся', () => {
  const existing = { role: 'designer', leadId: null, buildId: null, gradeFloor: null, employmentType: 'staff' };
  it('роль, лид, билд, грейд, дата грейдирования — запрещены', () => {
    expect(otherProfessionLockedFields({ role: 'lead' }, existing)).toEqual(['role']);
    expect(otherProfessionLockedFields({ leadId: 10, buildId: 3, gradeFloor: 'middle' }, existing)).toEqual([
      'leadId',
      'buildId',
      'gradeFloor',
    ]);
    expect(otherProfessionLockedFields({ nextGradingAt: '2026-12-01' }, { ...existing, nextGradingAt: null })).toEqual([
      'nextGradingAt',
    ]);
  });
  it('те же значения, имя, даты, активность — можно', () => {
    expect(
      otherProfessionLockedFields(
        { role: 'designer', leadId: null, fullName: 'Новое Имя', hiredAt: '2024-01-01', active: false },
        existing,
      ),
    ).toEqual([]);
  });
});

describe('список людей не из дизайна: фильтры и сортировка', () => {
  const row = (over: Partial<ProfessionRow> & { id: number; fullName: string }): ProfessionRow => ({
    email: `p${over.id}@example.test`,
    profession: 'analytics',
    specialty: null,
    role: 'designer',
    leadId: null,
    manualGrade: null,
    department: null,
    hiredAt: '2024-01-15T00:00:00.000Z',
    active: true,
    avatarUrl: null,
    employmentType: 'staff',
    ...over,
  });
  const rows = [
    row({ id: 1, fullName: 'Борис Б', manualGrade: 'middle', salary: 150 * K, specialty: 'Веб-аналитик' }),
    row({ id: 2, fullName: 'Анна А', manualGrade: 'senior', salary: null, specialty: 'Исследователь' }),
    row({ id: 3, fullName: 'Вера В', active: false, manualGrade: 'senior', dismissedAt: '2025-05-01T00:00:00.000Z' }),
    row({ id: 4, fullName: 'Глеб Г', salary: 90 * K, email: 'gleb.search@example.test' }),
  ];

  it('«Текущие» — без ушедших, «Все» — с ними; поиск по имени и почте', () => {
    expect(filterProfessionRows(rows, 'current', '').map((r) => r.id)).toEqual([1, 2, 4]);
    expect(filterProfessionRows(rows, 'all', '').map((r) => r.id)).toEqual([1, 2, 3, 4]);
    expect(filterProfessionRows(rows, 'all', 'вера').map((r) => r.id)).toEqual([3]);
    expect(filterProfessionRows(rows, 'current', 'GLEB.SEARCH').map((r) => r.id)).toEqual([4]);
  });

  it('ушедшие — в конце при любой сортировке', () => {
    expect(sortProfessionRows(rows, 'name', 'asc').map((r) => r.id)).toEqual([2, 1, 4, 3]);
    expect(sortProfessionRows(rows, 'name', 'desc').map((r) => r.id)).toEqual([4, 1, 2, 3]);
    expect(sortProfessionRows(rows, 'level', 'desc').map((r) => r.id)).toEqual([2, 1, 4, 3]);
  });

  it('«З/п»: ставки, затем «—», в обе стороны; должность — по алфавиту', () => {
    expect(sortProfessionRows(rows, 'salary', 'desc').map((r) => r.id)).toEqual([1, 4, 2, 3]);
    expect(sortProfessionRows(rows, 'salary', 'asc').map((r) => r.id)).toEqual([4, 1, 2, 3]);
    expect(sortProfessionRows(rows, 'specialty', 'asc').map((r) => r.id)).toEqual([4, 1, 2, 3]);
  });
});

// ── Ревью 0.85.0 ────────────────────────────────────────────────────────


describe('тред владельца на /admin/audit — только владельцу', () => {
  const ownerSelf = { seesAllProfessions: isActingPrimaryAdmin({ primary: true, role: 'admin', active: true }, { impersonatorId: null }) };
  // Владелец через «Войти как»: в сессии — другой человек, владелец — в impersonatorId
  const ownerImpersonating = { seesAllProfessions: isActingPrimaryAdmin({ primary: false, role: 'lead', active: true }, { impersonatorId: 1 }) };
  const admin = { seesAllProfessions: false };
  const lead = { seesAllProfessions: false };

  it('страница в одном списке; владелец сам помечает тред, остальные — нет', () => {
    expect(UI_COMMENT_OWNER_ONLY_PAGES).toContain('/admin/audit');
    expect(uiCommentOwnerOnly('/admin/audit', ownerSelf)).toBe(true);
    expect(uiCommentOwnerOnly('/admin/audit', ownerImpersonating)).toBe(false);
    expect(uiCommentOwnerOnly('/admin/audit', admin)).toBe(false);
    expect(uiCommentOwnerOnly('/admin/users', ownerSelf)).toBe(false);
  });

  it('тред «только владелец» не видят админ, лид и владелец под имперсонацией', () => {
    const thread = { path: '/admin/audit', ownerOnly: true };
    expect(uiCommentVisible(thread, ownerSelf, HIDDEN)).toBe(true);
    for (const v of [admin, lead, ownerImpersonating]) expect(uiCommentVisible(thread, v, HIDDEN)).toBe(false);
    // Обычный тред той же страницы — всем, как раньше
    expect(uiCommentVisible({ path: '/admin/audit', ownerOnly: false }, admin, HIDDEN)).toBe(true);
  });

  it('условие Prisma — до take: без «только владелец», вкладок профессий и поп-апов скрытых', () => {
    expect(uiCommentVisibilityWhere(ownerSelf, HIDDEN)).toEqual({});
    expect(uiCommentVisibilityWhere(admin, [200])).toEqual({
      ownerOnly: false,
      NOT: [
        { path: '/admin/economics' },
        { path: { startsWith: '/admin/economics?' } },
        { path: { startsWith: '/admin/economics/' } },
        { path: { contains: 'prof=' } },
        { path: { endsWith: 'person=200' } },
        { path: { endsWith: 'id=200' } },
        { path: { endsWith: 'userId=200' } },
      ],
    });
  });
});

describe('«Экономика» — треды только владельцу (решение владельца 07.12.2026)', () => {
  const ownerSelf = { seesAllProfessions: isActingPrimaryAdmin({ primary: true, role: 'admin', active: true }, { impersonatorId: null }) };
  const ownerImpersonating = { seesAllProfessions: isActingPrimaryAdmin({ primary: false, role: 'lead', active: true }, { impersonatorId: 1 }) };
  const admin = { seesAllProfessions: false };
  const lead = { seesAllProfessions: false };

  it('новый тред владельца на «Экономике» и её вкладках помечается «только владелец»', () => {
    expect(UI_COMMENT_OWNER_PAGES).toContain('/admin/economics');
    for (const path of ['/admin/economics', '/admin/economics?prof=analytics', '/admin/economics#fot', '/admin/economics/year']) {
      expect(uiCommentOwnerOnly(path, ownerSelf)).toBe(true);
    }
    expect(uiCommentOwnerOnly('/admin/economics', ownerImpersonating)).toBe(false);
    expect(uiCommentOwnerOnly('/admin/economics', admin)).toBe(false);
    // Похожий путь — не та страница
    expect(uiCommentOwnerOnly('/admin/economics-old', ownerSelf)).toBe(false);
  });

  it('старые треды без пометки скрыты по пути: админ, лид и владелец под имперсонацией их не видят', () => {
    for (const path of ['/admin/economics', '/admin/economics?prof=research', '/admin/economics#fot', ' /admin/economics ']) {
      const old = { path, ownerOnly: false };
      expect(uiCommentVisible(old, ownerSelf, HIDDEN)).toBe(true);
      for (const v of [admin, lead, ownerImpersonating]) expect(uiCommentVisible(old, v, HIDDEN)).toBe(false);
    }
    // Новый, с пометкой, — тоже только владельцу
    expect(uiCommentVisible({ path: '/admin/economics', ownerOnly: true }, admin, HIDDEN)).toBe(false);
    // Остальные страницы — как раньше
    expect(uiCommentPathVisible('/admin/users', admin, HIDDEN)).toBe(true);
    expect(uiCommentPathVisible('/admin/economics-old', admin, HIDDEN)).toBe(true);
  });

  it('создать тред на «Экономике» не владелец не может: места для него нет', () => {
    // POST /api/ui-comments проверяет место тем же правилом (access.visible)
    expect(uiCommentPathVisible('/admin/economics', admin, [])).toBe(false);
    expect(uiCommentPathVisible('/admin/economics', ownerSelf, [])).toBe(true);
  });
});

describe('перенос при удалении лида или стардиза', () => {
  const t = (over: Partial<{ id: number; role: string; active: boolean; profession: string }> = {}) => ({
    id: 20,
    role: 'lead',
    active: true,
    profession: 'design',
    ...over,
  });
  it('активный лид, стардиз или админ из дизайна — можно', () => {
    expect(reassignTargetError(t(), 10)).toBeNull();
    expect(reassignTargetError(t({ role: 'stardiz' }), 10)).toBeNull();
    expect(reassignTargetError(t({ role: 'admin' }), 10)).toBeNull();
  });
  it('нет такого, сам удаляемый, не из дизайна, неактивный, дизайнер — 400', () => {
    expect(reassignTargetError(null, 10)).not.toBeNull();
    expect(reassignTargetError(t({ id: 10 }), 10)).toBe('Нельзя переназначить на самого себя');
    expect(reassignTargetError(t({ profession: 'analytics' }), 10)).toBe('Переносить можно только на человека из дизайна');
    expect(reassignTargetError(t({ active: false }), 10)).toBe('Переносить можно только на активного');
    expect(reassignTargetError(t({ role: 'designer' }), 10)).toBe('Переносить можно только на лида, стардиза или админа');
  });
});
