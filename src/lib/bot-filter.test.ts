import { expect, test } from 'vitest';
import { getBotFilterMode, getTagFilterValues, isTagFilterKey } from './bot-filter';

test('bots are hidden when no tag filter is set', () => {
  expect(getBotFilterMode([])).toBe('hidden');
  expect(getBotFilterMode(getTagFilterValues({ country: 'CZ', tag: '' }))).toBe('hidden');
});

test('tag=* includes every visit', () => {
  expect(getBotFilterMode(['*'])).toBe('all');
  expect(getBotFilterMode(['eq.*'])).toBe('all');
});

test('a bot tag filter shows bots only', () => {
  expect(getBotFilterMode(['bot'])).toBe('only');
  expect(getBotFilterMode(['eq.bot'])).toBe('only');
  expect(getBotFilterMode(['*', 'bot'])).toBe('only');
});

test('any other tag filter decides on its own', () => {
  expect(getBotFilterMode(['eq.campaign'])).toBe('custom');
  expect(getBotFilterMode(['neq.bot'])).toBe('custom');
  expect(getBotFilterMode(['bot', 'c.camp'])).toBe('custom');
});

test('tag filter keys include numbered ones', () => {
  expect(isTagFilterKey('tag')).toBe(true);
  expect(isTagFilterKey('tag2')).toBe(true);
  expect(isTagFilterKey('tags')).toBe(false);
  expect(getTagFilterValues({ tag: 'bot', tag1: '*', path: '/' })).toEqual(['bot', '*']);
});
