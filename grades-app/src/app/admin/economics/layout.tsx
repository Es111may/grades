import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/session';
import { loadIsOwner } from '@/lib/professionAccess';

/**
 * «Экономика» — только владельцу, вошедшему сам (решение владельца
 * 07.12.2026). Проверка здесь, а не только в page: loading.tsx оборачивает
 * страницу, и до её notFound() успел бы мелькнуть каркас с заголовком
 * «Экономика» (и ответ ушёл бы со статусом 200). Layout — снаружи этой
 * границы: остальным сразу 404, страница как будто не существует.
 * Страница проверяет ещё раз сама (layout и page рендерятся параллельно).
 */
export default async function EconomicsLayout({ children }: { children: React.ReactNode }) {
  const me = await requireRole('admin');
  if (!(await loadIsOwner(me))) notFound();
  return children;
}
