import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  getMemberExpectedContributions: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ getCurrentSession: mocks.getCurrentSession }));
vi.mock('@/lib/financial', () => ({
  getMemberExpectedContributions: mocks.getMemberExpectedContributions,
  setExpectedContribution: vi.fn(),
  setExpectedContributionsForMultipleMembers: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: { expectedContribution: { findMany: mocks.findMany } },
}));

import { GET } from './route';

const memberSession = { user: { id: 'member-a', role: 'MEMBER' } };
const expectedAmounts = {
  MONTHLY_CONTRIBUTION: 100,
  SOCIAL_WELFARE: 20,
  SPECIAL: 0,
};

function makeRequest(memberId) {
  const url = new URL('http://localhost/api/financial/expected-contribution');
  if (memberId) url.searchParams.set('memberId', memberId);
  return new Request(url);
}

describe('GET expected contributions authorization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getMemberExpectedContributions.mockResolvedValue(expectedAmounts);
    mocks.findMany.mockResolvedValue([]);
  });

  it('rejects unauthenticated callers', async () => {
    mocks.getCurrentSession.mockResolvedValue(null);

    const response = await GET(makeRequest('member-a'));

    expect(response.status).toBe(401);
    expect(mocks.getMemberExpectedContributions).not.toHaveBeenCalled();
  });

  it('allows a member to read their own expected contributions', async () => {
    mocks.getCurrentSession.mockResolvedValue(memberSession);

    const response = await GET(makeRequest('member-a'));

    expect(response.status).toBe(200);
    expect(mocks.getMemberExpectedContributions).toHaveBeenCalledWith('member-a');
  });

  it('forbids a member from reading another member', async () => {
    mocks.getCurrentSession.mockResolvedValue(memberSession);

    const response = await GET(makeRequest('member-b'));

    expect(response.status).toBe(403);
    expect(mocks.getMemberExpectedContributions).not.toHaveBeenCalled();
  });

  it('allows an admin to read any member', async () => {
    mocks.getCurrentSession.mockResolvedValue({
      user: { id: 'admin-a', role: 'ADMIN' },
    });

    const response = await GET(makeRequest('member-b'));

    expect(response.status).toBe(200);
    expect(mocks.getMemberExpectedContributions).toHaveBeenCalledWith('member-b');
  });

  it('forbids members from reading all members', async () => {
    mocks.getCurrentSession.mockResolvedValue(memberSession);

    const response = await GET(makeRequest());

    expect(response.status).toBe(403);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });
});