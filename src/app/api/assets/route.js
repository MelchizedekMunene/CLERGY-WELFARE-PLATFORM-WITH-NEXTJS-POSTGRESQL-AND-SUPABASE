// src/app/api/assets/route.js
// GET  /api/assets  - list all assets (authenticated users)
// POST /api/assets  - create a new asset (admin only)

import { prisma } from '@/lib/prisma';
import { getCurrentSession } from '@/lib/auth';

export async function GET(req) {
  try {
    const session = await getCurrentSession();
    if (!session) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const url = new URL(req.url);
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
    const limit = Math.min(20, Math.max(1, parseInt(url.searchParams.get('limit') || '10', 10)));
    const skip = (page - 1) * limit;

    // FIXED: Add optional data fetching to reduce payload
    // Query param: ?include=documents,investments (comma-separated)
    // Default behavior: only fetch basic asset info + document/investment counts
    const includeParam = url.searchParams.get('include') || '';
    const includeDocuments = includeParam.includes('documents');
    const includeInvestments = includeParam.includes('investments');

    // Get total count for pagination metadata
    const total = await prisma.asset.count();

    // Build dynamic include object based on query params
    const include = {
      createdBy: {
        select: { id: true, full_name: true },
      },
    };

    // Only fetch documents if explicitly requested
    if (includeDocuments) {
      include.documents = {
        select: {
          id: true,
          filename: true,
          url: true,
          is_sensitive: true,
          created_at: true,
          uploadedBy: {
            select: { id: true, full_name: true },
          },
        },
        orderBy: { created_at: 'desc' },
      };
    }

    // Only fetch investments if explicitly requested
    if (includeInvestments) {
      include.investments = {
        select: {
          id: true,
          total_amount: true,
          acquired_at: true,
        },
      };
    }

    const assets = await prisma.asset.findMany({
      skip,
      take: limit,
      orderBy: { created_at: 'desc' },
      include,
    });

    // For assets without documents/investments fetched, add document/investment counts
    let result = assets;
    if (!includeDocuments || !includeInvestments) {
      const assetIds = assets.map(a => a.id);
      
      // Fetch counts if not already included
      const counts = !includeDocuments || !includeInvestments
        ? await Promise.all(
            assetIds.map(async (assetId) => {
              const counts = {};
              if (!includeDocuments) {
                counts.document_count = await prisma.assetDocument.count({
                  where: { asset_id: assetId },
                });
              }
              if (!includeInvestments) {
                counts.investment_count = await prisma.assetInvestment.count({
                  where: { asset_id: assetId },
                });
              }
              return { assetId, ...counts };
            })
          )
        : null;

      if (counts) {
        const countMap = Object.fromEntries(
          counts.map(c => [c.assetId, c])
        );
        result = assets.map(asset => ({
          ...asset,
          ...countMap[asset.id],
        }));
      }
    }

    // For members, strip sensitive document URLs but keep the record visible
    if (session.user.role === 'MEMBER' && includeDocuments) {
      result = result.map(asset => ({
        ...asset,
        documents: asset.documents.map(doc => ({
          ...doc,
          url: doc.is_sensitive ? null : doc.url,  // null URL = restricted
        })),
      }));
    }

    return Response.json({
      success: true,
      data: result,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('GET /api/assets error:', error);
    return Response.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const session = await getCurrentSession();
    if (!session || session.user.role !== 'ADMIN') {
      return Response.json({ error: 'Unauthorized - Admin only' }, { status: 401 });
    }

    const body = await req.json();
    const { name, description, purchase_date, purchase_price, current_value } = body;

    if (!name) {
      return Response.json({ error: 'Asset name is required' }, { status: 400 });
    }

    const asset = await prisma.asset.create({
      data: {
        name,
        description: description || null,
        purchase_date: purchase_date ? new Date(purchase_date) : null,
        purchase_price: purchase_price ? parseFloat(purchase_price) : null,
        current_value: current_value ? parseFloat(current_value) : null,
        created_by: session.user.id,
      },
      include: {
        createdBy: { select: { id: true, full_name: true } },
        documents: true,
        investments: true,
      },
    });

    return Response.json(
      { success: true, data: asset, message: 'Asset created successfully' },
      { status: 201 }
    );
  } catch (error) {
    console.error('POST /api/assets error:', error);
    return Response.json({ error: error.message }, { status: 500 });
  }
}