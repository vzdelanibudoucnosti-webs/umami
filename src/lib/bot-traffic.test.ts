import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  classifySignals,
  classifyTraffic,
  DEFAULT_BOT_ASNS,
  getAiAgentReason,
  parseAsnList,
} from './bot-traffic';
import { getAsn } from './detect';

vi.mock('./detect', () => ({
  getAsn: vi.fn(),
}));

const getAsnMock = vi.mocked(getAsn);

const IP = '203.0.113.5';
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const visitor = { userAgent: CHROME, screen: '1920x1080', language: 'cs-CZ', country: 'CZ' };
const abroad = { ...visitor, country: 'DE' };

beforeEach(() => {
  vi.resetAllMocks();
  delete process.env.BOT_ASN;
  delete process.env.DISABLE_BOT_TAGGING;
  delete process.env.DISABLE_BOT_CHECK;
});

describe('real visitors stay untagged', () => {
  test.each([
    ['a desktop visitor from Czechia', visitor],
    ['a Czech speaker abroad', abroad],
    ['an English speaker in Czechia', { ...visitor, language: 'en-US' }],
    ['a Chinese speaker in Czechia', { ...visitor, language: 'zh-CN' }],
    ['a cloud VPN exit in Slovakia', { ...visitor, country: 'SK', asn: 16509 }],
    ['a visitor without a known country on a household network', { ...abroad, country: undefined }],
    [
      'the Facebook in-app browser',
      {
        ...visitor,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0.0.33.110]',
      },
    ],
    [
      'the Seznam browser',
      {
        ...visitor,
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Seznam.cz/9.1',
      },
    ],
    ['a visitor without a user agent', { ...visitor, userAgent: undefined }],
  ])('%s', (_label, signals) => {
    expect(classifySignals(signals)).toEqual({});
  });

  test.each([
    [13335, 'Cloudflare'],
    [36183, 'Akamai'],
    [54113, 'Fastly'],
    [9009, 'M247'],
    [5610, 'O2 Czech Republic'],
  ])('a visitor abroad on network %s (%s)', asn => {
    expect(classifySignals({ ...abroad, asn })).toEqual({});
  });
});

describe('AI agents are labelled, not hidden', () => {
  test.each([
    [
      'ChatGPT-User',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
    ],
    [
      'Claude-User',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
    ],
    [
      'Claude-Agent',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-Agent/1.0) Chrome/154.0.0.0 Safari/537.36',
    ],
    [
      'Perplexity-User',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
    ],
    [
      'Google-Agent',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent) Chrome/140.0.0.0 Safari/537.36',
    ],
  ])('%s by its user agent', (name, userAgent) => {
    expect(classifySignals({ ...abroad, userAgent })).toEqual({
      tag: 'ai-agent',
      reason: `ua:${name}`,
    });
  });

  test('an agent stays an agent when it runs on a cloud network with automation on', () => {
    expect(
      classifySignals({
        ...abroad,
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) (compatible; Claude-Agent/1.0) Chrome/154.0',
        automation: true,
        asn: 15169,
      }),
    ).toEqual({ tag: 'ai-agent', reason: 'ua:Claude-Agent' });
  });

  test.each([
    ['"https://chatgpt.com"', 'chatgpt.com'],
    ['g="https://agent.bot.goog"', 'agent.bot.goog'],
  ])('a Signature-Agent header %s', (signatureAgent, host) => {
    expect(classifySignals({ ...abroad, signatureAgent, asn: 8075 })).toEqual({
      tag: 'ai-agent',
      reason: `signature:${host}`,
    });
  });

  test.each([
    '"https://example.com"',
    '"https://chatgpt.com.evil.example"',
    'chatgpt.com',
    '',
    null,
  ])('an unknown Signature-Agent header %s is ignored', signatureAgent => {
    expect(getAiAgentReason(CHROME, signatureAgent)).toBeUndefined();
  });
});

describe('bots are tagged with a reason', () => {
  test.each([
    [
      'Googlebot',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/131.0.0.0 Safari/537.36',
    ],
    ['GPTBot', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)'],
    [
      'ClaudeBot',
      'Mozilla/5.0 AppleWebKit/537.36 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    ],
    ['headless Chrome', 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/158.0.0.0 Safari/537.36'],
  ])('%s by its user agent', (_label, userAgent) => {
    const { tag, reason } = classifySignals({ ...visitor, userAgent });

    expect(tag).toBe('bot');
    expect(reason).toMatch(/^ua(:|$)/);
  });

  test('DISABLE_BOT_CHECK turns the user agent rule off', () => {
    process.env.DISABLE_BOT_CHECK = '1';

    expect(classifySignals({ ...visitor, userAgent: 'Googlebot/2.1' })).toEqual({});
  });

  test('a browser that reports automation, even from Czechia', () => {
    expect(classifySignals({ ...visitor, automation: true })).toEqual({
      tag: 'bot',
      reason: 'webdriver',
    });
  });

  test.each(['1600x1600', '1280x1200', '800x600'])('the headless screen %s', screen => {
    expect(classifySignals({ ...visitor, screen })).toEqual({ tag: 'bot', reason: 'screen' });
  });

  test.each([
    ['zh-CN', 'CN'],
    ['zh-TW', 'US'],
    ['ZH', undefined],
  ])('Chinese language %s from %s', (language, country) => {
    expect(classifySignals({ ...visitor, language, country })).toEqual({
      tag: 'bot',
      reason: 'language',
    });
  });

  test('a cloud network abroad', () => {
    expect(classifySignals({ ...abroad, asn: 16509 })).toEqual({ tag: 'bot', reason: 'asn:16509' });
    expect(classifySignals({ ...abroad, country: undefined, asn: 16509 }).tag).toBe('bot');
  });

  test('uses the given network list', () => {
    expect(classifySignals({ ...abroad, asn: 5610 }, [5610]).tag).toBe('bot');
    expect(classifySignals({ ...abroad, asn: 16509 }, [])).toEqual({});
  });
});

describe('parseAsnList', () => {
  test('accepts numbers with or without the AS prefix and drops junk', () => {
    expect(parseAsnList(' 16509, AS14618 ,as15169,, x, -1, 1.5')).toEqual([16509, 14618, 15169]);
  });
});

describe('classifyTraffic', () => {
  test('tags a visitor from a default cloud network abroad and keeps the network', async () => {
    getAsnMock.mockResolvedValue(DEFAULT_BOT_ASNS[0]);

    await expect(classifyTraffic(IP, abroad)).resolves.toEqual({
      tag: 'bot',
      reason: `asn:${DEFAULT_BOT_ASNS[0]}`,
      asn: DEFAULT_BOT_ASNS[0],
    });
    expect(getAsnMock).toHaveBeenCalledWith(IP);
  });

  test('skips the network lookup for untagged local visitors', async () => {
    getAsnMock.mockResolvedValue(DEFAULT_BOT_ASNS[0]);

    await expect(classifyTraffic(IP, visitor)).resolves.toEqual({ asn: undefined });
    expect(getAsnMock).not.toHaveBeenCalled();
  });

  test('keeps the network of a tagged local visitor', async () => {
    getAsnMock.mockResolvedValue(24940);

    await expect(classifyTraffic(IP, { ...visitor, automation: true })).resolves.toEqual({
      tag: 'bot',
      reason: 'webdriver',
      asn: 24940,
    });
  });

  test('keeps the network of an untagged visitor from abroad', async () => {
    getAsnMock.mockResolvedValue(5610);

    await expect(classifyTraffic(IP, abroad)).resolves.toEqual({ asn: 5610 });
  });

  test('an AI agent on a cloud network is not turned into a bot', async () => {
    getAsnMock.mockResolvedValue(15169);

    await expect(
      classifyTraffic(IP, { ...abroad, userAgent: `${CHROME} Claude-Agent/1.0` }),
    ).resolves.toEqual({ tag: 'ai-agent', reason: 'ua:Claude-Agent', asn: 15169 });
  });

  test('leaves a visitor untagged when the ASN database is unavailable', async () => {
    getAsnMock.mockResolvedValue(undefined);

    await expect(classifyTraffic(IP, abroad)).resolves.toEqual({ asn: undefined });
  });

  test('BOT_ASN replaces the default network list', async () => {
    process.env.BOT_ASN = 'AS5610';
    getAsnMock.mockResolvedValue(16509);

    await expect(classifyTraffic(IP, abroad)).resolves.toEqual({ asn: 16509 });

    getAsnMock.mockResolvedValue(5610);

    await expect(classifyTraffic(IP, abroad)).resolves.toMatchObject({ tag: 'bot' });
  });

  test('an empty BOT_ASN turns off the network rule', async () => {
    process.env.BOT_ASN = '';
    getAsnMock.mockResolvedValue(16509);

    await expect(classifyTraffic(IP, abroad)).resolves.toEqual({ asn: 16509 });
  });

  test('DISABLE_BOT_TAGGING restores the upstream behaviour', async () => {
    process.env.DISABLE_BOT_TAGGING = '1';

    await expect(classifyTraffic(IP, { ...visitor, screen: '800x600' })).resolves.toEqual({
      drop: false,
    });
    await expect(classifyTraffic(IP, { ...visitor, userAgent: 'Googlebot/2.1' })).resolves.toEqual({
      drop: true,
    });
    expect(getAsnMock).not.toHaveBeenCalled();
  });
});
