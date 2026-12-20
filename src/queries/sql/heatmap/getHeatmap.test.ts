import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/clickhouse', () => ({ default: {} }));
vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('@/lib/db', () => ({ CLICKHOUSE: 'clickhouse', PRISMA: 'prisma', runQuery: vi.fn() }));
vi.mock('@/queries/prisma', () => ({ getWebsite: vi.fn() }));

import { type HeatmapPoint, joinHeatmapPathClauses, pickSnapshotViewport } from './getHeatmap';

function point(pageY: number, pageH: number, count = 1): HeatmapPoint {
  return {
    x: 0,
    y: 0,
    pageX: 100,
    pageY,
    pageW: 1440,
    pageH,
    viewportW: 1440,
    viewportH: 900,
    count,
  };
}

describe('pickSnapshotViewport', () => {
  it('ignores a single taller outlier pageH', () => {
    const result = pickSnapshotViewport([point(865, 900, 3), point(450, 900), point(449, 2239)]);

    expect(result?.pageH).toBe(900);
  });

  it('extends past the most common pageH only to fit the clicks', () => {
    const result = pickSnapshotViewport([point(865, 900, 3), point(1500, 900)]);

    expect(result?.pageH).toBeGreaterThanOrEqual(1500);
    expect(result?.pageH).toBeLessThan(2239);
  });

  it('keeps pageH when all clicks agree', () => {
    expect(pickSnapshotViewport([point(100, 3000, 2)])?.pageH).toBe(3000);
  });
});

describe('joinHeatmapPathClauses', () => {
  const paths = [
    { name: 'path', operator: 'eq', value: '/a' },
    { name: 'path', paramName: 'path1', operator: 'eq', value: '/b' },
  ] as any;
  const clauses = ['p = /a', 'p = /b'];

  it('ANDs path filters by default', () => {
    expect(joinHeatmapPathClauses({}, paths, clauses)).toBe('and p = /a\n      and p = /b');
  });

  it('ORs path filters when the request matches any', () => {
    expect(joinHeatmapPathClauses({ match: 'any' }, paths, clauses)).toBe(
      'and (\n        p = /a\n        or p = /b\n      )',
    );
  });

  it('ORs the path filters of a match-any segment among themselves', () => {
    expect(
      joinHeatmapPathClauses({ segmentAnyKeys: ['path', 'path1'] } as any, paths, clauses),
    ).toBe('and (\n        p = /a\n        or p = /b\n      )');
  });

  it('ANDs a request path filter with the segment group', () => {
    const three = [...paths, { name: 'path', paramName: 'path2', operator: 'eq', value: '/c' }];

    expect(
      joinHeatmapPathClauses({ segmentAnyKeys: ['path', 'path1'] } as any, three, [
        ...clauses,
        'p = /c',
      ]),
    ).toBe('and p = /c\n      and (\n        p = /a\n        or p = /b\n      )');
  });
});
