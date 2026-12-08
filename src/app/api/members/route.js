// Protected endpoint to fetch all members (Admin only)
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../auth/[...nextauth]/route';
import { prisma } from '@/lib/prisma';

export async function GET(request) {
  try {
    // Validate that requester is an ADMIN
    const session = await getServerSession(authOptions);

    if (!session || session.user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Unauthorized. Admin access required.' },
        { status: 403 }
      );
    }

    // FIXED: Add pagination support to prevent loading all members into memory
    const url = new URL(request.url);
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
    const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') || '20', 10)));
    const skip = (page - 1) * limit;

    // Get total count for pagination
    const total = await prisma.user.count({
      where: { role: 'MEMBER' },
    });

    // Fetch all members (exclude password field)
    const members = await prisma.user.findMany({
      where: {
        role: 'MEMBER',
      },
      select: {
        id: true,
        full_name: true,
        email: true,
        phone: true,
        church_name: true,
        role: true,
        is_active: true,
        created_at: true,
        updated_at: true,
      },
      orderBy: {
        created_at: 'desc',
      },
      skip,
      take: limit,
    });

    return NextResponse.json(
      {
        members,
        count: members.length,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Fetch members error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
