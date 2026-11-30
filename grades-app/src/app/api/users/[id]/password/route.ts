export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/session';
import { writeAudit, AUDIT_ACTIONS } from '@/lib/audit';
import { canIssuePassword } from '@/lib/permissions';
import { DESIGN_ONLY } from '@/lib/profession';

const PostSchema = z.object({
  /** Если задан — используем этот пароль. Иначе сгенерируем сами. */
  password: z.string().min(8).max(128).optional(),
});

const ALPHABET =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; // без 0/O/1/I/l

function generatePassword(length = 12): string {
  let out = '';
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  for (let i = 0; i < length; i++) {
    out += ALPHABET[arr[i] % ALPHABET.length];
  }
  return out;
}

/**
 * POST /api/users/[id]/password
 *
 * Кто может выдавать пароли (синхронизировано с правами на ИПР —
 * lib/checklistPermissions.ts):
 *   - admin    — любому, кроме других админов: пароль админа меняет только
 *                он сам (из своей карточки)
 *   - lead     — designer'у или stardiz'у, у которого leadId/stardizId = me.id
 *   - stardiz  — designer'у, у которого stardizId или leadId = me.id
 *
 * Лиды и стардизы НЕ могут выдавать пароли другим лидам/админам и самим
 * себе — только своим подопечным. Иначе это эскалация привилегий.
 *
 * Body: { password? }. Если password не передан — генерим случайный.
 * Ответ: { password } — открытый текст показываем один раз, чтобы выдающий
 * скопировал и переслал владельцу.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const me = await getCurrentUser();
  if (!me) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const userId = parseInt(params.id, 10);
  if (isNaN(userId)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId, ...DESIGN_ONLY },
    select: {
      id: true,
      email: true,
      role: true,
      leadId: true,
      stardizId: true,
    },
  });
  if (!user) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Лид: designer+stardiz из его scope. Стардиз: только designer из его scope.
  // Логика как у `canCreateChecklistFor` из checklistPermissions.ts, только
  // без «себе» — пароль самому себе через эту ручку не выдашь. Хелпер общий с
  // модалкой «Изменить» и меню «⋯» поп-апа 360 — пункты видят ровно те, кого
  // пустит сервер.
  if (!canIssuePassword({ id: me.id, role: me.role }, user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const parsed = PostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid payload', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const password = parsed.data.password ?? generatePassword(12);
  const passwordHash = await bcrypt.hash(password, 10);

  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash },
  });

  await writeAudit({
    actorId: me.id,
    action: AUDIT_ACTIONS.USER_PASSWORD_CHANGED,
    targetType: 'user',
    targetId: userId,
    // Сам пароль НЕ логируем — это пишется как «факт смены», а не значение.
    reason: parsed.data.password ? 'manual' : 'generated',
  });

  return NextResponse.json({ ok: true, password });
}
