import { BOT_TAG } from '@/lib/constants';
import { getAsn } from '@/lib/detect';

// Screen sizes that only headless browsers and crawler farms report.
export const BOT_SCREENS = ['1600x1600', '1280x1200', '800x600'];

// Visitors from these countries are never tagged for their language alone.
export const LOCAL_COUNTRIES = ['CZ', 'SK'];

// Hosting and cloud networks that serve datacenters, not households. CDNs that also carry
// consumer privacy relays (Cloudflare WARP, iCloud Private Relay via Akamai and Fastly) are
// left out on purpose, so real visitors behind them stay visible.
export const DEFAULT_BOT_ASNS = [
  16509, // Amazon
  14618, // Amazon
  15169, // Google
  396982, // Google Cloud
  8075, // Microsoft Azure
  14061, // DigitalOcean
  16276, // OVH
  24940, // Hetzner
  213230, // Hetzner Cloud
  63949, // Akamai Connected Cloud (Linode)
  20473, // Vultr
  31898, // Oracle Cloud
  45102, // Alibaba Cloud
  37963, // Alibaba Cloud
  132203, // Tencent Cloud
  45090, // Tencent Cloud
  136907, // Huawei Cloud
  12876, // Scaleway
  51167, // Contabo
  60781, // Leaseweb
  28753, // Leaseweb
  9009, // M247
];

export interface BotSignals {
  screen?: string;
  language?: string;
  country?: string;
  asn?: number;
}

export function parseAsnList(value: string): number[] {
  return value
    .split(',')
    .map(n => Number(n.trim().replace(/^AS/i, '')))
    .filter(n => Number.isInteger(n) && n > 0);
}

export function getBotAsns(): number[] {
  const value = process.env.BOT_ASN;

  return value === undefined ? DEFAULT_BOT_ASNS : parseAsnList(value);
}

export function isBotTraffic(
  { screen, language, country, asn }: BotSignals,
  botAsns: number[] = DEFAULT_BOT_ASNS,
): boolean {
  if (screen && BOT_SCREENS.includes(screen)) {
    return true;
  }

  if (
    language?.toLowerCase().startsWith('zh') &&
    !LOCAL_COUNTRIES.includes(country?.toUpperCase() ?? '')
  ) {
    return true;
  }

  return !!asn && botAsns.includes(asn);
}

export async function getBotTag(
  ip: string,
  signals: Omit<BotSignals, 'asn'>,
): Promise<string | undefined> {
  if (process.env.DISABLE_BOT_TAGGING) {
    return undefined;
  }

  const botAsns = getBotAsns();

  if (isBotTraffic(signals, botAsns)) {
    return BOT_TAG;
  }

  const asn = botAsns.length ? await getAsn(ip) : undefined;

  return asn && botAsns.includes(asn) ? BOT_TAG : undefined;
}
