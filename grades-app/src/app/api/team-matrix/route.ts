export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/session';
import { DESIGN_ONLY } from '@/lib/profession';
import { canManageUsers } from '@/lib/permissions';

export async function GET() {
  const me = await getCurrentUser();
  if (!me || !canManageUsers(me.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // 9-Box — только дизайн, у любого зрителя (lib/profession)
  const cells = await prisma.teamMatrixCell.findMany({
    where: { user: DESIGN_ONLY },
    select: {
      userId: true,
      potentialLevel: true,
      performanceLevel: true,
      updatedAt: true,
    },
  });

  return NextResponse.json(cells);
}
