import { getCurrentSession } from '@/lib/auth';
import { getMemberFinancialOverview } from '@/lib/financial';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function GET() {
  try {
    const session = await getCurrentSession();
    if (!session) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, ...noStore });
    }

    if (session.user.role !== 'MEMBER') {
      return Response.json({ error: 'Forbidden' }, { status: 403, ...noStore });
    }

    const data = await getMemberFinancialOverview(session.user.id);
    return Response.json(
      { success: true, data },
      noStore
    );
  } catch (error) {
    console.error('GET /api/financial/member-overview error:', error);
    return Response.json(
      { error: error.message || 'Failed to load financial overview' },
      { status: 500, ...noStore }
    );
  }
}
