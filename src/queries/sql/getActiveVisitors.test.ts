import { afterEach, expect, test, vi } from 'vitest';
import { getActiveVisitors } from './getActiveVisitors';

const { rawQueryMock } = vi.hoisted(() => ({
  rawQueryMock: vi.fn(async (_query: string, _params: Record<string, unknown>) => [
    { visitors: 1 },
  ]),
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    rawQuery: rawQueryMock,
  },
}));

vi.mock('@/lib/clickhouse', () => ({
  default: {},
}));

vi.mock('@/lib/db', () => ({
  PRISMA: 'prisma',
  CLICKHOUSE: 'clickhouse',
  runQuery: (queries: Record<string, () => unknown>) => queries.prisma(),
}));

afterEach(() => {
  rawQueryMock.mockClear();
  delete process.env.SHOW_BOT_TRAFFIC;
});

test('does not count sessions tagged as bots', async () => {
  await getActiveVisitors('00000000-0000-0000-0000-000000000001');

  expect(rawQueryMock.mock.calls[0][0]).toContain("coalesce(tag, '') != 'bot'");
});

test('counts every session when SHOW_BOT_TRAFFIC is set', async () => {
  process.env.SHOW_BOT_TRAFFIC = '1';

  await getActiveVisitors('00000000-0000-0000-0000-000000000001');

  expect(rawQueryMock.mock.calls[0][0]).not.toContain('tag');
});
