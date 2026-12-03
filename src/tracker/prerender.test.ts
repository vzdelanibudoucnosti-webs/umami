import { expect, test, vi } from 'vitest';

// Fork-only guard (see the prerender comment at the end of index.ts). It lives in its own
// file so a merge from upstream cannot drop it silently, and so this tracker instance is
// the only one in the window.
test('sends no page view while prerendering and exactly one after activation', async () => {
  const script = document.createElement('script');
  script.src = 'https://analytics.example.com/script.js';
  script.dataset.websiteId = 'website-id';

  Object.defineProperties(document, {
    currentScript: { configurable: true, value: script },
    readyState: { configurable: true, value: 'complete' },
    prerendering: { configurable: true, value: true },
    visibilityState: { configurable: true, value: 'hidden' },
  });

  const fetchMock = vi.fn().mockResolvedValue({ json: vi.fn().mockResolvedValue({}) });
  vi.stubGlobal('fetch', fetchMock);

  await import('./index');

  const pageviews = () =>
    fetchMock.mock.calls
      .map(([, init]) => JSON.parse(init.body))
      .filter(
        request => request.type === 'event' && request.payload?.url && !request.payload?.name,
      );

  // A prerender the visitor never opens must not count as a visit.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(pageviews()).toHaveLength(0);

  Object.defineProperties(document, {
    prerendering: { configurable: true, value: false },
    visibilityState: { configurable: true, value: 'visible' },
  });
  document.dispatchEvent(new Event('prerenderingchange'));

  await vi.waitFor(() => expect(pageviews()).toHaveLength(1));
  expect(pageviews()[0].payload.url).toBe(window.location.href);
});
