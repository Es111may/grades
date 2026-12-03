import { describe, it, expect } from 'vitest';
import { userForViewer } from '../userResponse';
import { avatarVersion } from '../avatar';

// Выдуманная запись: ни имён, ни реальных сумм
const row = {
  id: 7,
  leadId: 10,
  profession: 'design',
  email: 'test@example.com',
  fullName: 'Тест Тестов',
  passwordHash: '$2a$10$fake',
  active: false,
  employmentType: 'staff',
  dismissedAt: new Date('2026-09-01'),
  dismissalType: 'voluntary',
  dismissalReason: 'Переезд',
  plannedRaiseSetAt: new Date('2026-08-01'),
  plannedRaiseAt: null,
  plannedRaiseSalary: 100_000,
  plannedRaiseNote: 'после проекта',
  plannedRaiseSetById: 10,
  plannedRaiseBaselineAt: new Date('2026-07-01'),
  avatarUrl: 'data:image/jpeg;base64,AAAA',
};

const admin = { id: 1, role: 'admin' };
const ownLead = { id: 10, role: 'lead' };
const otherLead = { id: 11, role: 'lead' };
const stardiz = { id: 20, role: 'stardiz' };

describe('userForViewer', () => {
  it('хэш пароля не уходит никому, даже админу', () => {
    expect(userForViewer(row, admin)).not.toHaveProperty('passwordHash');
    expect(userForViewer(row, ownLead)).not.toHaveProperty('passwordHash');
  });

  it('база пересмотра — служебная, не уходит никому', () => {
    for (const me of [admin, ownLead, otherLead, stardiz, null]) {
      expect(userForViewer(row, me)).not.toHaveProperty('plannedRaiseBaselineAt');
    }
    expect(row.plannedRaiseBaselineAt).toEqual(new Date('2026-07-01'));
  });

  it('админ видит увольнение целиком и пересмотр', () => {
    const r = userForViewer(row, admin);
    expect(r.dismissedAt).toEqual(row.dismissedAt);
    expect(r.dismissalType).toBe('voluntary');
    expect(r.dismissalReason).toBe('Переезд');
    expect(r.plannedRaiseSalary).toBe(100_000);
  });

  it('лид видит дату, но не тип и не причину', () => {
    const r = userForViewer(row, ownLead);
    expect(r.dismissedAt).toEqual(row.dismissedAt);
    expect(r).not.toHaveProperty('dismissalType');
    expect(r).not.toHaveProperty('dismissalReason');
  });

  it('пересмотр — только своему лиду', () => {
    expect(userForViewer(row, ownLead).plannedRaiseSalary).toBe(100_000);
    const r = userForViewer(row, otherLead);
    for (const k of [
      'plannedRaiseSetAt',
      'plannedRaiseAt',
      'plannedRaiseSalary',
      'plannedRaiseNote',
      'plannedRaiseSetById',
      'plannedRaiseBaselineAt',
    ]) {
      expect(r).not.toHaveProperty(k);
    }
  });

  it('стардиз и без сессии — ни увольнения, ни пересмотра', () => {
    for (const me of [stardiz, null]) {
      const r = userForViewer(row, me);
      expect(r).not.toHaveProperty('dismissedAt');
      expect(r).not.toHaveProperty('dismissalType');
      expect(r).not.toHaveProperty('dismissalReason');
      expect(r).not.toHaveProperty('plannedRaiseSalary');
    }
  });

  it('остальные поля не трогает и исходник не мутирует', () => {
    const r = userForViewer(row, stardiz);
    expect(r.fullName).toBe(row.fullName);
    expect(r.active).toBe(false);
    expect(row.passwordHash).toBe('$2a$10$fake');
    expect(row.dismissalType).toBe('voluntary');
  });

  it('аватар — ссылкой /api/avatar, без base64', () => {
    for (const me of [admin, ownLead, stardiz, null]) {
      expect(userForViewer(row, me).avatarUrl).toBe(
        `/api/avatar/7?v=${avatarVersion(row.avatarUrl)}&s=96`,
      );
    }
    expect(row.avatarUrl).toMatch(/^data:/);
  });

  it('нет аватара — null', () => {
    expect(userForViewer({ ...row, avatarUrl: null }, admin).avatarUrl).toBeNull();
  });
});

describe('userForViewer — перерывы в работе (0.87.0)', () => {
  // Выдуманный вернувшийся: найм 10.03.2020, перерыв 01.09–25.11.2025, сейчас работает
  const D = (d: string) => new Date(`${d}T00:00:00.000Z`);
  const returnee = {
    ...row,
    active: true,
    hiredAt: D('2020-03-10'),
    dismissedAt: null,
    employmentBreaks: [{ leftAt: D('2025-09-01'), returnedAt: D('2025-11-25') }],
  };

  it('админ и лид — даты перерывов днями и длина для стажа', () => {
    for (const me of [admin, ownLead, otherLead]) {
      const r = userForViewer(returnee, me) as Record<string, unknown>;
      expect(r.employmentBreaks).toEqual([{ leftAt: '2025-09-01', returnedAt: '2025-11-25' }]);
      expect(r.breakGap).toEqual({ months: 2, days: 24 });
    }
  });

  it('стардиз и аноним — только длина, дат нет вовсе', () => {
    for (const me of [stardiz, { id: 30, role: 'designer' }, null]) {
      const r = userForViewer(returnee, me) as Record<string, unknown>;
      expect(r).not.toHaveProperty('employmentBreaks');
      expect(r.breakGap).toEqual({ months: 2, days: 24 });
      expect(JSON.stringify(r)).not.toContain('2025-09-01');
      expect(JSON.stringify(r)).not.toContain('2025-11-25');
    }
  });

  it('без перерывов в include — пустые поля (ответ затирает старое в строке)', () => {
    const r = userForViewer({ ...returnee, employmentBreaks: [] }, admin) as Record<string, unknown>;
    expect(r.employmentBreaks).toEqual([]);
    expect(r.breakGap).toEqual({ months: 0, days: 0 });
  });

  it('запись без include перерывов — полей нет, как раньше', () => {
    const r = userForViewer(row, admin) as Record<string, unknown>;
    expect(r).not.toHaveProperty('employmentBreaks');
    expect(r).not.toHaveProperty('breakGap');
  });
});
