import {
  type APIRequestContext,
  type Browser,
  type BrowserContextOptions,
  chromium,
  expect,
  test,
} from '@playwright/test';
import { type Auth, authHeaders, deleteWebsite, loginPage, loginViaApi } from './helpers';

// Real browsers visit a page that carries the tracker, then the API is asked what was stored.
// A person is simulated by launching Chromium without its automation flag, so
// navigator.webdriver is false as it is for every real visitor. A bot is the default Playwright
// browser, which reports navigator.webdriver like other automation tools do.
// The network rule needs geo/GeoLite2-ASN.mmdb (pnpm build:geo).
// E2E_CHROMIUM_PATH points at a Chromium binary when Playwright's own is not installed.
const executablePath = process.env.E2E_CHROMIUM_PATH || undefined;

const CHROME_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const CHROME_LINUX = CHROME_WINDOWS.replace('Windows NT 10.0; Win64; x64', 'X11; Linux x86_64');

// Addresses are only used for the network they belong to.
const IP = {
  czHousehold: '89.24.0.10',
  deHousehold: '91.0.0.10',
  china: '1.192.0.10',
  aws: '3.80.0.11',
  azure: '20.0.0.12',
  googleCloud: '34.100.0.10',
  unlistedHosting: '185.220.101.5',
  googlebot: '66.249.66.1',
};

type Visit = {
  name: string;
  // person: no automation flag. automated: Playwright's default browser.
  browser: 'person' | 'automated';
  ip: string;
  country: string;
  context: BrowserContextOptions;
  headers?: Record<string, string>;
  tag: 'bot' | 'ai-agent' | null;
  reason?: string | RegExp;
};

const visits: Visit[] = [
  {
    name: 'a parent on a desktop in Czechia',
    browser: 'person',
    ip: IP.czHousehold,
    country: 'CZ',
    context: {
      userAgent: CHROME_WINDOWS,
      locale: 'cs-CZ',
      screen: { width: 1920, height: 1080 },
    },
    tag: null,
  },
  {
    name: 'a parent on a phone in Czechia',
    browser: 'person',
    ip: IP.czHousehold,
    country: 'CZ',
    context: {
      userAgent: SAFARI_IPHONE,
      locale: 'cs-CZ',
      screen: { width: 390, height: 844 },
      viewport: { width: 390, height: 664 },
    },
    tag: null,
  },
  {
    name: 'a Czech speaker in Germany',
    browser: 'person',
    ip: IP.deHousehold,
    country: 'DE',
    context: { userAgent: CHROME_WINDOWS, locale: 'cs-CZ', screen: { width: 1536, height: 864 } },
    tag: null,
  },
  {
    name: 'an English speaker in Czechia',
    browser: 'person',
    ip: IP.czHousehold,
    country: 'CZ',
    context: { userAgent: CHROME_WINDOWS, locale: 'en-US', screen: { width: 1440, height: 900 } },
    tag: null,
  },
  {
    name: 'an unlisted hosting network without automation (known gap)',
    browser: 'person',
    ip: IP.unlistedHosting,
    country: 'DE',
    context: { userAgent: CHROME_WINDOWS, locale: 'en-US', screen: { width: 1920, height: 1080 } },
    tag: null,
  },
  {
    name: 'an automated browser that looks like Chrome in Czechia',
    browser: 'automated',
    ip: IP.czHousehold,
    country: 'CZ',
    context: {
      userAgent: CHROME_WINDOWS,
      locale: 'cs-CZ',
      screen: { width: 1920, height: 1080 },
    },
    tag: 'bot',
    reason: 'webdriver',
  },
  {
    name: 'an automated crawler on an unlisted hosting network',
    browser: 'automated',
    ip: IP.unlistedHosting,
    country: 'DE',
    context: { userAgent: CHROME_WINDOWS, locale: 'en-US', screen: { width: 1920, height: 1080 } },
    tag: 'bot',
    reason: 'webdriver',
  },
  {
    name: 'headless Chrome with its default user agent',
    browser: 'automated',
    ip: IP.aws,
    country: 'US',
    context: {
      userAgent: CHROME_LINUX.replace('Chrome/', 'HeadlessChrome/'),
      locale: 'en-US',
    },
    tag: 'bot',
    reason: /^ua/,
  },
  {
    name: 'Googlebot rendering the page',
    browser: 'person',
    ip: IP.googlebot,
    country: 'US',
    context: {
      userAgent:
        'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/131.0.0.0 Safari/537.36',
      locale: 'en-US',
    },
    tag: 'bot',
    reason: /^ua/,
  },
  {
    name: 'a crawler farm with a 1600x1600 screen and Chinese language',
    browser: 'person',
    ip: IP.china,
    country: 'CN',
    context: { userAgent: CHROME_WINDOWS, locale: 'zh-CN', screen: { width: 1600, height: 1600 } },
    tag: 'bot',
    reason: 'screen',
  },
  {
    name: 'a Chinese-language browser abroad',
    browser: 'person',
    ip: IP.china,
    country: 'SG',
    context: { userAgent: CHROME_WINDOWS, locale: 'zh-CN', screen: { width: 1920, height: 1080 } },
    tag: 'bot',
    reason: 'language',
  },
  {
    name: 'a stealth crawler on Amazon',
    browser: 'person',
    ip: IP.aws,
    country: 'US',
    context: { userAgent: CHROME_WINDOWS, locale: 'en-US', screen: { width: 1920, height: 1080 } },
    tag: 'bot',
    reason: /^asn:\d+$/,
  },
  {
    name: 'ChatGPT fetching a page for a user',
    browser: 'automated',
    ip: IP.azure,
    country: 'US',
    context: {
      userAgent:
        'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
      locale: 'en-US',
    },
    tag: 'ai-agent',
    reason: 'ua:ChatGPT-User',
  },
  {
    name: 'the Claude agent browser on Google Cloud',
    browser: 'automated',
    ip: IP.googleCloud,
    country: 'US',
    context: {
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-Agent/1.0) Chrome/154.0.0.0 Safari/537.36',
      locale: 'en-US',
      screen: { width: 1280, height: 800 },
    },
    tag: 'ai-agent',
    reason: 'ua:Claude-Agent',
  },
  {
    name: 'Google-Agent',
    browser: 'automated',
    ip: IP.googleCloud,
    country: 'US',
    context: {
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent) Chrome/140.0.0.0 Safari/537.36',
      locale: 'en-US',
    },
    tag: 'ai-agent',
    reason: 'ua:Google-Agent',
  },
  {
    name: 'the ChatGPT agent with a signed request on Azure',
    browser: 'automated',
    ip: IP.azure,
    country: 'US',
    context: { userAgent: CHROME_LINUX, locale: 'en-US', screen: { width: 1280, height: 800 } },
    headers: { 'signature-agent': '"https://chatgpt.com"' },
    tag: 'ai-agent',
    reason: 'signature:chatgpt.com',
  },
];

const people = visits.filter(visit => visit.tag === null).length;
const bots = visits.filter(visit => visit.tag === 'bot').length;
const agents = visits.filter(visit => visit.tag === 'ai-agent').length;

test.describe('Bot traffic', () => {
  test.describe.configure({ mode: 'serial' });

  let auth: Auth;
  let websiteId: string;
  let baseURL: string;
  let personBrowser: Browser;
  let automatedBrowser: Browser;
  const startAt = Date.now() - 60_000;

  const range = () => `startAt=${startAt}&endAt=${Date.now() + 60_000}`;

  async function pageviews(request: APIRequestContext, filter: string) {
    const response = await request.get(
      `/api/websites/${websiteId}/stats?${range()}${filter ? `&${filter}` : ''}`,
      { headers: authHeaders(auth) },
    );

    expect(response.status()).toBe(200);

    return Number((await response.json()).pageviews);
  }

  async function sessionProperties(request: APIRequestContext, path: string) {
    const sessions = await request.get(
      `/api/websites/${websiteId}/sessions?${range()}&tag=*&path=${encodeURIComponent(path)}`,
      { headers: authHeaders(auth) },
    );

    expect(sessions.status()).toBe(200);

    const { data } = await sessions.json();

    expect(data, `one session for ${path}`).toHaveLength(1);

    const properties = await request.get(
      `/api/websites/${websiteId}/sessions/${data[0].id}/properties`,
      { headers: authHeaders(auth) },
    );

    expect(properties.status()).toBe(200);

    return Object.fromEntries(
      (await properties.json()).map((row: Record<string, unknown>) => [
        row.dataKey,
        row.stringValue ?? row.numberValue,
      ]),
    ) as Record<string, string | number>;
  }

  test.beforeAll(async ({ playwright, browserName }, testInfo) => {
    test.skip(browserName !== 'chromium', 'The automation flag is a Chromium switch.');

    baseURL = testInfo.project.use.baseURL as string;

    const request = await playwright.request.newContext({ baseURL });

    auth = await loginViaApi(request);

    const response = await request.post('/api/websites', {
      headers: authHeaders(auth),
      data: { name: `Bot traffic ${Date.now()}`, domain: 'localhost' },
    });

    expect(response.status()).toBe(200);
    websiteId = (await response.json()).id;
    await request.dispose();

    personBrowser = await chromium.launch({
      executablePath,
      args: ['--disable-blink-features=AutomationControlled'],
    });
    automatedBrowser = await chromium.launch({ executablePath });
  });

  test.afterAll(async ({ playwright }) => {
    await personBrowser?.close();
    await automatedBrowser?.close();

    if (websiteId) {
      const request = await playwright.request.newContext({ baseURL });

      await deleteWebsite(request, auth, websiteId);
      await request.dispose();
    }
  });

  for (const [index, visit] of visits.entries()) {
    const path = `/e2e-visit/${index}`;

    test(`${visit.tag ?? 'visible'}: ${visit.name}`, async ({ request }) => {
      const browser = visit.browser === 'person' ? personBrowser : automatedBrowser;
      const context = await browser.newContext({
        ...visit.context,
        extraHTTPHeaders: {
          'x-forwarded-for': visit.ip,
          'cf-ipcountry': visit.country,
          ...visit.headers,
        },
      });
      const page = await context.newPage();

      // The visited page is served from the Umami origin so the tracker posts same-origin.
      await page.route(`${baseURL}/e2e-visit/**`, route =>
        route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html lang="cs"><head><title>Visit</title>
            <script defer src="/script.js" data-website-id="${websiteId}"></script></head>
            <body><h1>Visit</h1></body></html>`,
        }),
      );

      const sent = page.waitForResponse(
        response => response.url().endsWith('/api/send') && response.request().method() === 'POST',
      );

      await page.goto(`${baseURL}${path}`);
      expect((await sent).status()).toBe(200);
      expect(await page.evaluate(() => navigator.webdriver)).toBe(visit.browser === 'automated');
      await context.close();

      const filter = `path=${encodeURIComponent(path)}`;

      // Stored in every case: nothing is dropped any more.
      expect(await pageviews(request, `${filter}&tag=*`), 'stored').toBe(1);
      // The default view hides bots and nothing else.
      expect(await pageviews(request, filter), 'default view').toBe(visit.tag === 'bot' ? 0 : 1);
      expect(await pageviews(request, `${filter}&tag=bot`), 'bots only').toBe(
        visit.tag === 'bot' ? 1 : 0,
      );
      expect(await pageviews(request, `${filter}&tag=ai-agent`), 'AI agents').toBe(
        visit.tag === 'ai-agent' ? 1 : 0,
      );

      const properties = await sessionProperties(request, path);

      if (visit.reason instanceof RegExp) {
        expect(properties.traffic_reason).toMatch(visit.reason);
      } else {
        expect(properties.traffic_reason).toBe(visit.reason);
      }

      if (visit.country === 'CZ' && !visit.tag) {
        expect(properties.asn, 'no network lookup for local visitors').toBeUndefined();
      } else {
        expect(Number(properties.asn), 'network number').toBeGreaterThan(0);
      }
    });
  }

  test('reports and the filter bar agree on what is hidden', async ({ request }) => {
    const context = await personBrowser.newContext({ baseURL, locale: 'en-US' });
    const page = await context.newPage();

    expect(await pageviews(request, '')).toBe(people + agents);
    expect(await pageviews(request, 'tag=*')).toBe(people + agents + bots);
    expect(await pageviews(request, 'tag=bot')).toBe(bots);
    expect(await pageviews(request, 'tag=ai-agent')).toBe(agents);

    await loginPage(page, request);
    await page.goto(`/websites/${websiteId}`);

    const botFilter = page.getByTestId('bot-filter');

    await expect(botFilter).toHaveAttribute('data-mode', 'hidden');
    await expect(botFilter).toContainText(/hidden/i);

    await botFilter.click();
    await page.getByRole('menuitemradio', { name: /included/i }).click();
    await expect(page).toHaveURL(/[?&]tag=(\*|%2A)/);
    await expect(botFilter).toHaveAttribute('data-mode', 'all');

    await botFilter.click();
    await page.getByRole('menuitemradio', { name: /bots only/i }).click();
    await expect(page).toHaveURL(/[?&]tag=bot/);
    await expect(botFilter).toHaveAttribute('data-mode', 'only');

    await botFilter.click();
    await page.getByRole('menuitemradio', { name: /hidden/i }).click();
    await expect(page).not.toHaveURL(/[?&]tag=/);
    await expect(botFilter).toHaveAttribute('data-mode', 'hidden');
    await context.close();
  });
});
