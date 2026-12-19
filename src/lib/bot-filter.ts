import { BOT_TAG } from '@/lib/constants';

// Tag filter value that turns the default bot hiding off: `tag=*` returns every visit.
export const ALL_TAGS = '*';

// hidden: default, bot traffic is excluded. all: nothing is excluded. only: bot traffic alone.
// custom: an explicit tag filter decides.
export type BotFilterMode = 'hidden' | 'all' | 'only' | 'custom';

export function isTagFilterKey(key: string) {
  return key.replace(/\d+$/, '') === 'tag';
}

export function getTagFilterValues(params: Record<string, any> = {}): string[] {
  return Object.keys(params)
    .filter(key => isTagFilterKey(key) && params[key] !== undefined && params[key] !== '')
    .map(key => String(params[key]));
}

export function getBotFilterMode(tagValues: string[]): BotFilterMode {
  const explicit = tagValues.filter(value => value !== ALL_TAGS);

  if (explicit.length) {
    return explicit.every(value => value === BOT_TAG || value === `eq.${BOT_TAG}`)
      ? 'only'
      : 'custom';
  }

  return tagValues.length ? 'all' : 'hidden';
}
