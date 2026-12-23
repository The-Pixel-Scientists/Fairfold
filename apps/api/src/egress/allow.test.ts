// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { isAllowed, parseAllowList, parseEntry } from './allow.ts';

describe('parseEntry', () => {
  it('reads a host, a port and every name under a domain', () => {
    expect(parseEntry('Hooks.Example.org')).toEqual({
      host: 'hooks.example.org',
      under: false,
      port: 443,
    });
    expect(parseEntry('db.example.org:5432')).toEqual({
      host: 'db.example.org',
      under: false,
      port: 5432,
    });
    expect(parseEntry('*.example.org')).toEqual({ host: 'example.org', under: true, port: 443 });
  });

  it.each([
    '*',
    '*.org',
    'localhost',
    'https://example.org',
    'example.org/path',
    '192.0.2.1',
    '[2001:db8::1]:443',
    'example.org:0',
    'example.org:70000',
    'exa*mple.org',
    '*.*.example.org',
    '-example.org',
  ])('refuses %s', (entry) => {
    expect(parseEntry(entry)).toBeUndefined();
  });
});

describe('parseAllowList', () => {
  it('splits on spaces, commas and lines, and names what it cannot read', () => {
    expect(parseAllowList(' a.example.org, b.example.org:8443\n*  c.example.org')).toEqual({
      allowed: [
        { host: 'a.example.org', under: false, port: 443 },
        { host: 'b.example.org', under: false, port: 8443 },
        { host: 'c.example.org', under: false, port: 443 },
      ],
      unread: ['*'],
    });
  });

  it('allows nothing when it is empty', () => {
    expect(parseAllowList('')).toEqual({ allowed: [], unread: [] });
  });
});

describe('isAllowed', () => {
  const { allowed } = parseAllowList('hooks.example.org *.example.net db.example.org:5432');

  it.each([
    ['hooks.example.org', 443, true],
    ['HOOKS.example.org.', 443, true],
    ['hooks.example.org', 5432, false],
    ['x.hooks.example.org', 443, false],
    ['example.org', 443, false],
    ['a.example.net', 443, true],
    ['a.b.example.net', 443, true],
    // Not the domain itself, and not a name that only ends the same way.
    ['example.net', 443, false],
    ['badexample.net', 443, false],
    ['a.example.net.evil.example', 443, false],
    ['db.example.org', 5432, true],
    ['db.example.org', 443, false],
  ] as const)('%s on %i: %s', (host, port, expected) => {
    expect(isAllowed(allowed, host, port)).toBe(expected);
  });
});
