export const dynamic = 'force-dynamic';

import { requireRole } from '@/lib/session';
import { loadIsOwner } from '@/lib/professionAccess';
import {
  ensureBuildNames,
  ensureNonGradingBuilds,
  ensureProjectsSeeded,
} from '@/lib/oneTimeMigrations';
import AppHeader from '@/components/AppHeader';
import AssessmentReminder from '@/components/AssessmentReminder';
import DraftsReminder from '@/components/DraftsReminder';
import CommentsLayer from '@/components/comments/CommentsLayer';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Phase 10: stardiz получает доступ к /admin/users — пускаем его
  // в layout. Подстраницы /admin/matrix и /admin/grades делают
  // дополнительный role-guard через canEditMatrix.
  const user = await requireRole(['admin', 'lead', 'stardiz']);
  // Билды переименовали в названия отделов (май 2026) — миграция
  // идемпотентная, мгновенный no-op после первого срабатывания.
  await ensureBuildNames();
  // Билд «Коммуникации» (без грейдов) — чтобы его можно было выбрать в
  // «Изменить». Тоже no-op после первого срабатывания.
  await ensureNonGradingBuilds();
  // Справочник проектов: один раз при первом запуске заливает
  // начальный список (Phase 24). Дальше — управляется через UI.
  await ensureProjectsSeeded();
  const isAdminish = user.role === 'admin' || user.role === 'lead';
  const isLeadLike = user.role === 'lead' || user.role === 'stardiz';
  // «Экономика» — только владельцу, вошедшему сам (решение владельца
  // 07.12.2026). Не админу — без запроса; страница спросит из кэша
  const isOwner = await loadIsOwner(user);
  const navItems = isAdminish
    ? [
        { href: '/admin/users', label: 'Команда' },
        { href: '/admin/matrix', label: 'Скиллы' },
        { href: '/admin/grades', label: 'Грейды' },
        { href: '/lead/assessments', label: 'Оценки' },
        // «Экономика» (Phase 23.6b) — только владелец; страница проверяет сама
        ...(isOwner ? [{ href: '/admin/economics', label: 'Экономика' }] : []),
        // Аудит-лог (Phase 19) — admin и lead. Стардизам не показываем,
        // как договорились с Pavel'ом.
        { href: '/admin/audit', label: 'Действия' },
        ...(isLeadLike ? [{ href: '/admin/lead-reviews', label: 'Мой портрет' }] : []),
        { href: '/admin/features', label: 'Функционал' },
      ]
    : [
        { href: '/admin/users', label: 'Команда' },
        { href: '/lead/assessments', label: 'Все оценки' },
        ...(isLeadLike ? [{ href: '/admin/lead-reviews', label: 'Мой портрет' }] : []),
        { href: '/admin/features', label: 'Функционал' },
      ];
  return (
    <>
      <AppHeader
        user={{ id: user.id, fullName: user.name ?? user.email ?? '—', role: user.role }}
        navItems={navItems}
      />
      {/* Капсулы-уведомления живут ПОД Dynamic Island-хедером.
          pt-3 = 12px компенсирует sticky-сдвиг острова (`top-3`): его
          flow-бокс на 12px выше визуального положения, без поправки
          капсула заезжала бы под остров. Внутри капсулы держат зазор
          8px (mt-2). DraftsReminder — асинхронный server-component,
          сам fetch'ит зависшие черновики; возвращает null, если их нет. */}
      <div className="pt-3">
        <AssessmentReminder />
        <DraftsReminder />
      </div>
      {children}
      {/* Комментарии к интерфейсу (как в Figma) — только админу и лидам:
          стардизу и дизайнеру слой не отдаём вовсе */}
      {(user.role === 'admin' || user.role === 'lead') && (
        <CommentsLayer
          viewer={{ id: user.id, role: user.role, fullName: user.name ?? user.email ?? '—' }}
        />
      )}
    </>
  );
}
