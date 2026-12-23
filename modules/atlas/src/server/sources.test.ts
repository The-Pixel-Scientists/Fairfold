// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { readSources, SOURCES } from './sources.ts';

const source = (change: Record<string, unknown> = {}) => ({
  key: 'open-grants',
  title: 'Synthetic open grants',
  url: 'https://data.example.org/grants.json',
  format: 'json',
  licence: 'CC BY 4.0',
  licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
  credit: 'Synthetic publishers',
  ...change,
});

const read = (value: unknown) => readSources({ [SOURCES]: JSON.stringify(value) });

describe('readSources', () => {
  it('reads the list in order, and none from an empty setting', () => {
    expect(readSources({})).toEqual([]);
    expect(readSources({ [SOURCES]: ' ' })).toEqual([]);
    const found = read([source({ since: '2020-04-01' }), source({ key: 'second' })]);
    expect(found.map(({ key }) => key)).toEqual(['open-grants', 'second']);
    expect(found[0]).toMatchObject({ since: '2020-04-01' });
    expect(found[0]?.url.host).toBe('data.example.org');
  });

  it.each([
    [{ url: 'http://data.example.org/' }, 'url'],
    [{ url: 'https://user:word@data.example.org/' }, 'url'],
    [{ key: 'Not a key' }, 'key'],
    [{ credit: '' }, 'credit'],
    [{ licence: undefined }, 'licence'],
    [{ format: 'xlsx' }, 'format'],
    [{ since: 'last year' }, 'since'],
  ])('refuses %j, naming the field and never its value', (change, field) => {
    expect(() => read([source(change)])).toThrow(
      `${SOURCES}: source 1 has a ${field} that is missing or not valid.`,
    );
  });

  it('refuses a licence that forbids this use', () => {
    for (const kind of ['by-nc', 'by-nd', 'by-nc-sa', 'by-nc-nd']) {
      expect(() =>
        read([source({ licenceUrl: `https://creativecommons.org/licenses/${kind}/4.0/` })]),
      ).toThrow('forbids commercial use or changed copies');
    }
  });

  it('refuses a list that is not one, and a key used twice', () => {
    expect(() => readSources({ [SOURCES]: '{' })).toThrow('must be a JSON list');
    expect(() => read({})).toThrow('must be a JSON list');
    expect(() => read([source(), source()])).toThrow(SOURCES);
  });
});
