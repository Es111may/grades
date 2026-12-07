export const dynamic = 'force-dynamic';

import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/session';
import { loadIsOwner } from '@/lib/professionAccess';
import { sectionsFor, updatesFor, type FeatureRole } from '@/lib/features';
import FeaturesView from './FeaturesView';

/**
 * /admin/features — «Функционал»: что нового и что умеет сервис, под роль.
 * Админ, лид и стардиз (доступ — admin/layout). Фильтрация по роли — здесь,
 * на сервере: стардизу записи про зарплаты даже не уходят. Про «Экономику»
 * — только владельцу (решение владельца 07.12.2026), другим админам тоже нет.
 */
export default async function FeaturesPage() {
  const me = await getCurrentUser();
  if (!me?.id) redirect('/auth/signin');
  const role = me.role as FeatureRole;
  if (role !== 'admin' && role !== 'lead' && role !== 'stardiz') redirect('/');
  const owner = await loadIsOwner(me);
  return <FeaturesView role={role} updates={updatesFor(role, { owner })} sections={sectionsFor(role, { owner })} />;
}
