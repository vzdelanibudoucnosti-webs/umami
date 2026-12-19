import { isbot, isbotMatch } from 'isbot';
import { AI_AGENT_TAG, BOT_TAG } from '@/lib/constants';
import { getAsn } from '@/lib/detect';

// Screen sizes that only headless browsers and crawler farms report.
export const BOT_SCREENS = ['1600x1600', '1280x1200', '800x600'];

// Visitors from these countries are never tagged for their language or network, so a local
// parent on a VPN with a local exit stays visible.
export const LOCAL_COUNTRIES = ['CZ', 'SK'];

// Hosting and cloud networks that serve datacenters, not households. CDNs that also carry
// consumer privacy relays (Cloudflare WARP, iCloud Private Relay via Akamai and Fastly) and
// M247, the main network of consumer VPN exits, are left out on purpose.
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
];

// AI assistants and agents that fetch or browse a page because a person asked them to.
// They count as visits: stored with the `ai-agent` tag and shown in reports by default.
// Crawlers that collect pages for training or a search index are not listed here.
export const AI_AGENT_USER_AGENTS = [
  'ChatGPT-User',
  'Claude-User',
  'Claude-Agent',
  'Perplexity-User',
  'Google-Agent',
  'GoogleAgent-Mariner',
  'NovaAct',
  'MistralAI-User',
  'Amzn-User',
  'meta-externalfetcher',
];

// Hosts that sign agent requests with Web Bot Auth (Signature-Agent header). The signature
// is not verified, so the header only labels the visit.
export const AI_AGENT_SIGNERS = ['chatgpt.com', 'agent.bot.goog'];

export interface TrafficSignals {
  userAgent?: string;
  signatureAgent?: string | null;
  // The tracker saw navigator.webdriver or another automation marker in the browser.
  automation?: boolean;
  screen?: string;
  language?: string;
  country?: string;
  asn?: number;
}

export interface TrafficClass {
  tag?: string;
  // Why the visit was tagged, stored with the session as `traffic_reason`.
  reason?: string;
}

export interface Traffic extends TrafficClass {
  asn?: number;
  // Upstream behaviour, kept for DISABLE_BOT_TAGGING: a declared bot is not stored at all.
  drop?: boolean;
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

export function isLocalCountry(country?: string) {
  return LOCAL_COUNTRIES.includes(country?.toUpperCase() ?? '');
}

export function getAiAgentReason(
  userAgent?: string,
  signatureAgent?: string | null,
): string | undefined {
  const ua = userAgent?.toLowerCase() ?? '';
  const name = AI_AGENT_USER_AGENTS.find(token => ua.includes(token.toLowerCase()));

  if (name) {
    return `ua:${name}`;
  }

  const hosts = [...(signatureAgent ?? '').matchAll(/https:\/\/([a-z0-9.-]+)/gi)].map(match =>
    match[1].toLowerCase(),
  );
  const signer = AI_AGENT_SIGNERS.find(host => hosts.includes(host));

  return signer ? `signature:${signer}` : undefined;
}

function getDeclaredBotReason(userAgent?: string): string | undefined {
  if (process.env.DISABLE_BOT_CHECK || !isbot(userAgent)) {
    return undefined;
  }

  const match = isbotMatch(userAgent);

  return match ? `ua:${match}`.slice(0, 100) : 'ua';
}

// The single ordered list of rules. The first one that matches decides.
export function classifySignals(
  signals: TrafficSignals,
  botAsns: number[] = DEFAULT_BOT_ASNS,
): TrafficClass {
  const { userAgent, signatureAgent, automation, screen, language, country, asn } = signals;
  const aiAgent = getAiAgentReason(userAgent, signatureAgent);

  if (aiAgent) {
    return { tag: AI_AGENT_TAG, reason: aiAgent };
  }

  const declaredBot = getDeclaredBotReason(userAgent);

  if (declaredBot) {
    return { tag: BOT_TAG, reason: declaredBot };
  }

  if (automation) {
    return { tag: BOT_TAG, reason: 'webdriver' };
  }

  if (screen && BOT_SCREENS.includes(screen)) {
    return { tag: BOT_TAG, reason: 'screen' };
  }

  if (isLocalCountry(country)) {
    return {};
  }

  if (language?.toLowerCase().startsWith('zh')) {
    return { tag: BOT_TAG, reason: 'language' };
  }

  if (asn && botAsns.includes(asn)) {
    return { tag: BOT_TAG, reason: `asn:${asn}` };
  }

  return {};
}

export async function classifyTraffic(
  ip: string,
  signals: Omit<TrafficSignals, 'asn'>,
): Promise<Traffic> {
  if (process.env.DISABLE_BOT_TAGGING) {
    return { drop: !!getDeclaredBotReason(signals.userAgent) };
  }

  const botAsns = getBotAsns();
  const local = isLocalCountry(signals.country);
  const early = classifySignals(signals, botAsns);
  // The network is looked up for every visit from abroad and for every tagged one, so the
  // list of networks can be tuned from stored data. Local untagged visitors are left alone.
  const asn = early.tag || !local ? await getAsn(ip) : undefined;
  const result = early.tag ? early : classifySignals({ ...signals, asn }, botAsns);

  return { ...result, asn };
}
