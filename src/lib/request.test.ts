import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { checkAuth } from '@/lib/auth';
import { fetchWebsite } from '@/lib/load';
import { getWebsiteSegment } from '@/queries/prisma';
import { getQueryFilters, parseRequest, resolvePeriodDateRange } from './request';

vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgresql://user:pass@localhost:5432/umami?schema=public';
  delete process.env.DATABASE_REPLICA_URL;
});

vi.mock('@/lib/auth', () => ({
  checkAuth: vi.fn(),
}));

vi.mock('@/lib/load', () => ({
  fetchAccount: vi.fn(),
  fetchWebsite: vi.fn(),
}));

vi.mock('@/queries/prisma', () => ({
  getWebsiteSegment: vi.fn(),
}));

const checkAuthMock = vi.mocked(checkAuth);
const fetchWebsiteMock = vi.mocked(fetchWebsite);
const getWebsiteSegmentMock = vi.mocked(getWebsiteSegment);

beforeEach(() => {
  checkAuthMock.mockReset();
  fetchWebsiteMock.mockReset();
  getWebsiteSegmentMock.mockReset();
  fetchWebsiteMock.mockResolvedValue({ id: 'website-1' } as any);
});

test('leaves explicit date parameters unchanged when period is omitted', () => {
  const params = { startAt: 100, endAt: 200, timezone: 'UTC' };

  expect(resolvePeriodDateRange(params)).toBe(params);
});

test('resolves a timezone-aware period into UTC timestamps', () => {
  const params = resolvePeriodDateRange(
    { period: 'today', timezone: 'America/Los_Angeles' },
    new Date('2026-07-24T12:00:00.000Z'),
  );

  expect(params).toMatchObject({
    startAt: +new Date('2026-07-24T07:00:00.000Z'),
    endAt: +new Date('2026-07-25T06:59:59.999Z'),
    timezone: 'America/Los_Angeles',
  });
});

test("combines a saved segment's session property filters with active filters", async () => {
  getWebsiteSegmentMock.mockResolvedValue({
    parameters: {
      filters: [],
      sessionPropertyFilters: [{ propertyName: 'plan', dataType: 1, operator: 'eq', value: 'pro' }],
    },
  } as any);

  const filters = await getQueryFilters(
    {
      startAt: String(+new Date('2026-09-01T00:00:00.000Z')),
      endAt: String(+new Date('2026-09-02T00:00:00.000Z')),
      segment: 'segment-1',
      spf0: '1.eq.country.US',
    },
    'website-1',
  );

  expect(filters.sessionPropertyFilters).toEqual([
    { propertyName: 'country', dataType: 1, operator: 'eq', value: 'US' },
    { propertyName: 'plan', dataType: 1, operator: 'eq', value: 'pro' },
  ]);
  expect(filters.startDate).toEqual(new Date('2026-09-01T00:00:00.000Z'));
  expect(filters.endDate).toEqual(new Date('2026-09-02T00:00:00.000Z'));
});

// Segment filter names are stored as free-form strings. A stored filter named after a query
// option (e.g. timezone, which is interpolated into SQL) must not replace the validated value.
test('ignores saved segment filters that are not filter columns', async () => {
  getWebsiteSegmentMock.mockResolvedValue({
    parameters: {
      filters: [
        { name: 'timezone', operator: 'eq', value: "UTC'; select 1; --" },
        { name: 'unit', operator: 'eq', value: 'x' },
        { name: 'browser', operator: 'eq', value: 'chrome' },
      ],
    },
  } as any);

  const filters = await getQueryFilters(
    {
      startAt: String(+new Date('2026-09-01T00:00:00.000Z')),
      endAt: String(+new Date('2026-09-02T00:00:00.000Z')),
      timezone: 'America/New_York',
      unit: 'day',
      segment: 'segment-1',
    },
    'website-1',
  );

  expect(filters.timezone).toBe('America/New_York');
  expect(filters.unit).toBe('day');
  expect(filters.browser).toBe('eq.chrome');
});

test('a match-any segment keeps its OR to its own filters', async () => {
  getWebsiteSegmentMock.mockResolvedValue({
    parameters: {
      filters: [
        { name: 'referrer', operator: 're', value: 'chatgpt' },
        { name: 'utmSource', operator: 're', value: 'chatgpt' },
      ],
      match: 'any',
    },
  } as any);

  const filters = await getQueryFilters(
    {
      startAt: String(+new Date('2026-09-01T00:00:00.000Z')),
      endAt: String(+new Date('2026-09-02T00:00:00.000Z')),
      segment: 'segment-1',
      country: 'CZ',
    },
    'website-1',
  );

  expect(filters.segmentAnyKeys).toEqual(['referrer', 'utmSource']);
  expect(filters.match).toBeUndefined();
  expect(filters.country).toBe('CZ');
});

test('a match-any segment with a single filter needs no group', async () => {
  getWebsiteSegmentMock.mockResolvedValue({
    parameters: {
      filters: [{ name: 'referrer', operator: 'eq', value: 'chatgpt.com' }],
      match: 'any',
    },
  } as any);

  const filters = await getQueryFilters(
    {
      startAt: String(+new Date('2026-09-01T00:00:00.000Z')),
      endAt: String(+new Date('2026-09-02T00:00:00.000Z')),
      segment: 'segment-1',
      country: 'CZ',
    },
    'website-1',
  );

  expect(filters.segmentAnyKeys).toBeUndefined();
  expect(filters.match).toBeUndefined();
  expect(filters.country).toBe('CZ');
});

// The API accepts segments and cohorts without `filters` (e.g. created through the API or by
// older versions), so applying one must not throw.
test('applies a saved segment that has no filters array', async () => {
  getWebsiteSegmentMock.mockResolvedValue({
    parameters: {
      sessionPropertyFilters: [{ propertyName: 'plan', dataType: 1, operator: 'eq', value: 'pro' }],
    },
  } as any);

  const filters = await getQueryFilters(
    {
      startAt: String(+new Date('2026-09-01T00:00:00.000Z')),
      endAt: String(+new Date('2026-09-02T00:00:00.000Z')),
      segment: 'segment-1',
    },
    'website-1',
  );

  expect(filters.sessionPropertyFilters).toEqual([
    { propertyName: 'plan', dataType: 1, operator: 'eq', value: 'pro' },
  ]);
});

test('applies a saved cohort that has no filters array', async () => {
  getWebsiteSegmentMock.mockResolvedValue({
    parameters: { dateRange: '30day', action: { type: 'path', value: '/signup' } },
  } as any);

  const filters = await getQueryFilters(
    {
      startAt: String(+new Date('2026-09-01T00:00:00.000Z')),
      endAt: String(+new Date('2026-09-02T00:00:00.000Z')),
      cohort: 'cohort-1',
    },
    'website-1',
  );

  expect(filters).toMatchObject({ cohort_path: 'eq./signup' });
  expect(filters).toHaveProperty('cohort_startDate');
});

// The API accepts segments and cohorts without `filters` (e.g. created through the API or by
// older versions), so applying one must not throw.
test('applies a saved segment that has no filters array', async () => {
  getWebsiteSegmentMock.mockResolvedValue({
    parameters: {
      sessionPropertyFilters: [{ propertyName: 'plan', dataType: 1, operator: 'eq', value: 'pro' }],
    },
  } as any);

  const filters = await getQueryFilters(
    {
      startAt: String(+new Date('2026-09-01T00:00:00.000Z')),
      endAt: String(+new Date('2026-09-02T00:00:00.000Z')),
      segment: 'segment-1',
    },
    'website-1',
  );

  expect(filters.sessionPropertyFilters).toEqual([
    { propertyName: 'plan', dataType: 1, operator: 'eq', value: 'pro' },
  ]);
});

test('applies a saved cohort that has no filters array', async () => {
  getWebsiteSegmentMock.mockResolvedValue({
    parameters: { dateRange: '30day', action: { type: 'path', value: '/signup' } },
  } as any);

  const filters = await getQueryFilters(
    {
      startAt: String(+new Date('2026-09-01T00:00:00.000Z')),
      endAt: String(+new Date('2026-09-02T00:00:00.000Z')),
      cohort: 'cohort-1',
    },
    'website-1',
  );

  expect(filters).toMatchObject({ cohort_path: 'eq./signup' });
  expect(filters).toHaveProperty('cohort_startDate');
});

test('parseRequest blocks a session pending required 2FA setup', async () => {
  // A password alone must not unlock the API for accounts that are required to use 2FA.
  checkAuthMock.mockResolvedValue({ user: { id: 'user-1' }, twoFactorSetupPending: true } as any);

  const { error } = await parseRequest(new Request('http://localhost/api/websites'));
  const response = error();

  expect(response.status).toBe(403);
  await expect(response.json()).resolves.toMatchObject({
    error: { code: 'two-factor-error-setup-required' },
  });
});

test('parseRequest lets a session pending required 2FA setup reach routes that opt in', async () => {
  checkAuthMock.mockResolvedValue({ user: { id: 'user-1' }, twoFactorSetupPending: true } as any);

  const { auth, error } = await parseRequest(
    new Request('http://localhost/api/2fa/setup/initiate'),
    null,
    { allowTwoFactorSetup: true },
  );

  expect(error).toBeUndefined();
  expect(auth.user.id).toBe('user-1');
});

test('parseRequest does not block an account that still uses the default password', async () => {
  // The password prompt is UI only. Existing API and MCP integrations owned by the seeded admin
  // must keep working after an upgrade.
  checkAuthMock.mockResolvedValue({ user: { id: 'admin-1' }, passwordChangeRequired: true } as any);

  const { auth, error } = await parseRequest(new Request('http://localhost/api/websites'));

  expect(error).toBeUndefined();
  expect(auth.user.id).toBe('admin-1');
});

test('parseRequest allows ordinary sessions on every route', async () => {
  checkAuthMock.mockResolvedValue({ user: { id: 'user-1' }, twoFactorSetupPending: false } as any);

  const { error } = await parseRequest(new Request('http://localhost/api/websites'));

  expect(error).toBeUndefined();
});

describe('bot traffic', () => {
  const range = {
    startAt: String(+new Date('2026-09-01T00:00:00.000Z')),
    endAt: String(+new Date('2026-09-02T00:00:00.000Z')),
  };

  afterEach(() => {
    delete process.env.SHOW_BOT_TRAFFIC;
  });

  test('hides events tagged as bots by default', async () => {
    const filters = await getQueryFilters(range, 'website-1');

    expect(filters.tag).toBe('neq.bot');
    expect(filters.hideBots).toBe(true);
  });

  test.each([
    ['shows only bots', { tag: 'eq.bot' }, 'eq.bot'],
    ['shows everything for any other tag filter', { tag: 'neq.none' }, 'neq.none'],
    ['keeps a numbered tag filter', { tag1: 'eq.bot' }, undefined],
  ])('an explicit tag filter %s', async (_label, params, tag) => {
    const filters = await getQueryFilters({ ...range, ...params }, 'website-1');

    expect(filters.tag).toBe(tag);
    expect(filters.hideBots).toBeUndefined();
  });

  test.each([
    ['tag', { tag: '*' }],
    ['numbered tag', { tag2: '*' }],
    ['tag rewritten by the filter dialog', { tag: 'eq.*' }],
  ])('%s with * shows everything and is not sent to SQL', async (_label, params) => {
    const filters = await getQueryFilters({ ...range, ...params }, 'website-1');

    expect(Object.keys(filters).filter(key => key.startsWith('tag'))).toEqual([]);
    expect(filters.hideBots).toBeUndefined();
  });

  test('an empty tag value keeps bots hidden', async () => {
    const filters = await getQueryFilters({ ...range, tag: '' }, 'website-1');

    expect(filters.tag).toBe('neq.bot');
    expect(filters.hideBots).toBe(true);
  });

  test('a tag filter from a saved segment replaces the default', async () => {
    getWebsiteSegmentMock.mockResolvedValue({
      parameters: { filters: [{ name: 'tag', operator: 'eq', value: 'bot' }] },
    } as any);

    const filters = await getQueryFilters({ ...range, segment: 'segment-1' }, 'website-1');

    expect(filters.tag).toBe('eq.bot');
    expect(filters.hideBots).toBeUndefined();
  });

  test('SHOW_BOT_TRAFFIC turns the default off', async () => {
    process.env.SHOW_BOT_TRAFFIC = '1';

    const filters = await getQueryFilters(range, 'website-1');

    expect(filters.tag).toBeUndefined();
  });

  test('is not added outside website queries', async () => {
    const filters = await getQueryFilters({});

    expect(filters.tag).toBeUndefined();
  });
});
