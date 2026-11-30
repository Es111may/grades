import { describe, expect, it, vi } from 'vitest';

// В тесте базы нет: модуль ставок для показа тянет клиент Prisma
vi.mock('../db', () => ({ prisma: {} }));

import { auditVisibilityWhere, canSeeAuditEntry } from '../auditVisibility';
import { normalizeUiCommentPath, uiCommentPageOf, uiCommentPathVisible } from '../uiCommentsShared';
import { rowSalary, salaryBatchEmails } from '../teamSalary';
import { BANDS_BY_PROFESSION, bandFor, hasBands } from '../salaryBands';
import { buildCompensation } from '../compensation';
import { otherProfessionLockedFields } from '../userUpdate';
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
      expect(canSeeAuditEntry(v, settings, [], HIDDEN)).toBe(true);
    }
  });

  it('условие Prisma — без NOT поверх IN: записи без цели не теряются', () => {
    const hidden = {
      OR: [{ targetType: { not: 'user' } }, { targetId: null }, { targetId: { notIn: HIDDEN } }],
    };
    expect(auditVisibilityWhere(OTHER_ADMIN, [], HIDDEN)).toEqual({ AND: [hidden] });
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
