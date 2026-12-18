import { beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_BOT_ASNS, getBotTag, isBotTraffic, parseAsnList } from './bot-traffic';
import { getAsn } from './detect';

vi.mock('./detect', () => ({
  getAsn: vi.fn(),
}));

const getAsnMock = vi.mocked(getAsn);

const IP = '203.0.113.5';
const visitor = { screen: '1920x1080', language: 'cs-CZ', country: 'CZ' };
const abroad = { ...visitor, country: 'DE' };

beforeEach(() => {
  vi.resetAllMocks();
  delete process.env.BOT_ASN;
  delete process.env.DISABLE_BOT_TAGGING;
});

describe('isBotTraffic', () => {
  test.each(['1600x1600', '1280x1200', '800x600'])('flags the headless screen %s', screen => {
    expect(isBotTraffic({ ...visitor, screen })).toBe(true);
  });

  test('keeps an ordinary visitor', () => {
    expect(isBotTraffic(visitor)).toBe(false);
  });

  test.each([
    ['zh-CN', 'CN'],
    ['zh-TW', 'US'],
    ['ZH', undefined],
  ])('flags Chinese language %s from %s', (language, country) => {
    expect(isBotTraffic({ ...visitor, language, country })).toBe(true);
  });

  test.each(['CZ', 'SK', 'cz'])('keeps Chinese language from local country %s', country => {
    expect(isBotTraffic({ ...visitor, language: 'zh-CN', country })).toBe(false);
  });

  test('keeps an English-speaking visitor from Czechia', () => {
    expect(isBotTraffic({ ...visitor, language: 'en-US' })).toBe(false);
  });

  test('flags a cloud network abroad', () => {
    expect(isBotTraffic({ ...abroad, asn: 16509 })).toBe(true);
    expect(isBotTraffic({ ...abroad, country: undefined, asn: 16509 })).toBe(true);
  });

  test.each(['CZ', 'SK'])('keeps a cloud network or VPN exit in %s', country => {
    expect(isBotTraffic({ ...visitor, country, asn: 16509 })).toBe(false);
  });

  test.each([
    [13335, 'Cloudflare'],
    [36183, 'Akamai'],
    [54113, 'Fastly'],
    [9009, 'M247'],
    [5610, 'O2 Czech Republic'],
  ])('keeps network %s (%s)', asn => {
    expect(isBotTraffic({ ...abroad, asn })).toBe(false);
  });

  test('uses the given network list', () => {
    expect(isBotTraffic({ ...abroad, asn: 5610 }, [5610])).toBe(true);
    expect(isBotTraffic({ ...abroad, asn: 16509 }, [])).toBe(false);
  });
});

describe('parseAsnList', () => {
  test('accepts numbers with or without the AS prefix and drops junk', () => {
    expect(parseAsnList(' 16509, AS14618 ,as15169,, x, -1, 1.5')).toEqual([16509, 14618, 15169]);
  });
});

describe('getBotTag', () => {
  test('tags a headless screen without an ASN lookup', async () => {
    await expect(getBotTag(IP, { ...visitor, screen: '800x600' })).resolves.toBe('bot');
    expect(getAsnMock).not.toHaveBeenCalled();
  });

  test('tags a visitor from a default cloud network abroad', async () => {
    getAsnMock.mockResolvedValue(DEFAULT_BOT_ASNS[0]);

    await expect(getBotTag(IP, abroad)).resolves.toBe('bot');
    expect(getAsnMock).toHaveBeenCalledWith(IP);
  });

  test('skips the network lookup for local visitors', async () => {
    getAsnMock.mockResolvedValue(DEFAULT_BOT_ASNS[0]);

    await expect(getBotTag(IP, visitor)).resolves.toBeUndefined();
    expect(getAsnMock).not.toHaveBeenCalled();
  });

  test('leaves a visitor from a household network untagged', async () => {
    getAsnMock.mockResolvedValue(5610);

    await expect(getBotTag(IP, abroad)).resolves.toBeUndefined();
  });

  test('leaves a visitor untagged when the ASN database is unavailable', async () => {
    getAsnMock.mockResolvedValue(undefined);

    await expect(getBotTag(IP, abroad)).resolves.toBeUndefined();
  });

  test('BOT_ASN replaces the default network list', async () => {
    process.env.BOT_ASN = 'AS5610';
    getAsnMock.mockResolvedValue(16509);

    await expect(getBotTag(IP, abroad)).resolves.toBeUndefined();

    getAsnMock.mockResolvedValue(5610);

    await expect(getBotTag(IP, abroad)).resolves.toBe('bot');
  });

  test('an empty BOT_ASN turns off the network rule and its lookup', async () => {
    process.env.BOT_ASN = '';

    await expect(getBotTag(IP, abroad)).resolves.toBeUndefined();
    expect(getAsnMock).not.toHaveBeenCalled();
  });

  test('DISABLE_BOT_TAGGING turns tagging off', async () => {
    process.env.DISABLE_BOT_TAGGING = '1';

    await expect(getBotTag(IP, { ...visitor, screen: '800x600' })).resolves.toBeUndefined();
    expect(getAsnMock).not.toHaveBeenCalled();
  });
});
