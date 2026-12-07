/**
 * Комментарии к интерфейсу «как в Figma» — только админ и лиды
 * (lib/uiComments). Не вошёл — 401, другая роль — 403.
 *
 * GET /api/ui-comments?page=/admin/users[&status=open|resolved]
 *   → { comments: UiCommentDto[] } — треды страницы и её поп-апов (поп-ап
 *     360 — /admin/users?person=5), старые сверху. page — страница без
 *     поп-апов (uiCommentPageOf): /admin/users, у портрета —
 *     /lead/portrait?id=5; параметр поп-апа, если пришёл, отрезается.
 * GET /api/ui-comments?path=/admin/users?person=5[&status=open|resolved]
 *   → то же, но ровно этот путь. path нормализуется (normalizeUiCommentPath:
 *     без hash, из search — только параметры места). В query — через
 *     encodeURIComponent. page важнее path, если пришли оба.
 * GET /api/ui-comments?scope=all[&status=open|resolved]
 *   → { comments: UiCommentDto[] } — все страницы, новые сверху, до 500.
 *
 * POST /api/ui-comments { path, anchor, text } → 201 UiCommentDto (новый тред)
 * POST /api/ui-comments { parentId, text }     → 201 UiCommentReplyDto (ответ;
 *   родитель — корень треда, path/anchor из тела не берём)
 *
 * Снимок места — отдельно: PUT/GET /api/ui-comments/[id]/screenshot. В
 * UiCommentDto — только screenshot { url, w, h }, байты здесь не читаются.
 *
 * Ошибки — { error: string } по-русски.
 */

export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/session';
import { uiCommentAccess } from '@/lib/professionAccess';
import {
  APP_VERSION,
  UI_COMMENT_REPLY_SELECT,
  UI_COMMENT_THREAD_SELECT,
  firstIssueMessage,
  isUiCommentOnPage,
  isUiCommentStatus,
  toCommentDto,
  toReplyDto,
  uiCommentCreateSchema,
  uiCommentPageSchema,
  uiCommentPathSchema,
  uiCommentReplySchema,
  uiCommentThreadsWhere,
  uiCommentsAccessError,
  type UiCommentThreadsQuery,
} from '@/lib/uiComments';

/** Предел выборки «все страницы»: больше разом никто не разберёт. */
const ALL_SCOPE_LIMIT = 500;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Текущий пользователь, если ему можно в комментарии, иначе готовый 401/403. */
async function authorize() {
  const me = await getCurrentUser();
  const denied = uiCommentsAccessError(me);
  if (denied || !me) {
    return { me: null, denied: bad(denied?.error ?? 'Нужно войти', denied?.status ?? 401) } as const;
  }
  return { me, denied: null } as const;
}

export async function GET(req: NextRequest) {
  const { me, denied } = await authorize();
  if (denied) return denied;

  const params = req.nextUrl.searchParams;
  const scope = params.get('scope');
  if (scope !== null && scope !== 'all') return bad('scope — только all');
  const status = params.get('status');
  if (status !== null && !isUiCommentStatus(status)) return bad('Статус — open или resolved');

  const filter = { ...(status ? { status } : {}) };
  let query: UiCommentThreadsQuery;
  if (scope === 'all') {
    query = { scope: 'all', ...filter };
  } else if (params.get('page') !== null) {
    const parsed = uiCommentPageSchema.safeParse(params.get('page'));
    if (!parsed.success) return bad(firstIssueMessage(parsed.error));
    query = { page: parsed.data, ...filter };
  } else {
    const parsed = uiCommentPathSchema.safeParse(params.get('path') ?? undefined);
    if (!parsed.success) return bad(firstIssueMessage(parsed.error));
    query = { path: parsed.data, ...filter };
  }

  // Вкладки профессий, поп-апы людей не из дизайна и треды «только
  // владелец» — только владельцу (lib/profession). Условием в запросе — до
  // take; после выборки — ещё раз, для старых ненормализованных путей
  const access = await uiCommentAccess(me);
  const rows = await prisma.uiComment.findMany({
    where: { AND: [uiCommentThreadsWhere(query), access.where] },
    select: UI_COMMENT_THREAD_SELECT,
    orderBy: { createdAt: scope === 'all' ? 'desc' : 'asc' },
    ...(scope === 'all' ? { take: ALL_SCOPE_LIMIT } : {}),
  });
  const page = 'page' in query ? query.page : null;
  const list = rows.filter((r) => (page === null || isUiCommentOnPage(r.path, page)) && access.visible(r));
  return NextResponse.json({ comments: list.map(toCommentDto) });
}

export async function POST(req: NextRequest) {
  const { me, denied } = await authorize();
  if (denied) return denied;

  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return bad('Некорректный запрос');

  // Ответ в тред: есть parentId
  const parentId = (body as { parentId?: unknown }).parentId;
  if (parentId !== undefined && parentId !== null) {
    const parsed = uiCommentReplySchema.safeParse(body);
    if (!parsed.success) return bad(firstIssueMessage(parsed.error));

    const parent = await prisma.uiComment.findUnique({
      where: { id: parsed.data.parentId },
      select: { id: true, parentId: true, path: true, ownerOnly: true },
    });
    if (!parent || !(await uiCommentAccess(me)).visible(parent)) return bad('Тред не найден', 404);
    // Треды плоские, как в Figma: ответ на ответ — в тот же тред
    if (parent.parentId !== null) return bad('Ответить можно только на тред, не на ответ');

    const reply = await prisma.uiComment.create({
      data: {
        path: parent.path,
        text: parsed.data.text,
        authorId: me.id,
        parentId: parent.id,
        // Ответ виден тем же, кому тред
        ownerOnly: parent.ownerOnly,
        appVersion: APP_VERSION,
      },
      select: UI_COMMENT_REPLY_SELECT,
    });
    return NextResponse.json(toReplyDto(reply), { status: 201 });
  }

  const parsed = uiCommentCreateSchema.safeParse(body);
  if (!parsed.success) return bad(firstIssueMessage(parsed.error));
  // Место, которого зритель не видит (вкладка профессии, чужой поп-ап), —
  // не его: тред стал бы невидим и ему самому
  const access = await uiCommentAccess(me);
  if (!access.visible({ path: parsed.data.path })) return bad('Нет такого места', 404);

  const thread = await prisma.uiComment.create({
    data: {
      path: parsed.data.path,
      anchor: parsed.data.anchor,
      text: parsed.data.text,
      authorId: me.id,
      // Владелец на странице, где видит людей не из дизайна (/admin/audit):
      // в тексте, якоре и снимке может быть такой человек — тред только его.
      // На «Экономике» — тоже: страница только его (07.12.2026)
      ownerOnly: access.ownerOnly(parsed.data.path),
      appVersion: APP_VERSION,
    },
    select: UI_COMMENT_THREAD_SELECT,
  });
  return NextResponse.json(toCommentDto(thread), { status: 201 });
}
