// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { GENERATED, generated, generatedFile, typeOf } from './generate.ts';

it('has been run since the API document last changed', async () => {
  expect(
    readFileSync(GENERATED, 'utf8') === (await generatedFile()),
    'Run: pnpm --filter @pixel-scientists/sdk generate',
  ).toBe(true);
});

describe('the type of a value', () => {
  it.each([
    [{ type: 'string', format: 'uuid' }, 'string'],
    [{ type: 'integer', minimum: 1 }, 'number'],
    [{ type: ['string', 'null'] }, '(string) | (null)'],
    [{ const: 'a' }, '"a"'],
    [{ enum: ['a', 2] }, '"a" | 2'],
    [{ anyOf: [{ type: 'string' }, { type: 'null' }] }, '(string) | (null)'],
    [{ allOf: [{ type: 'string' }, { type: 'number' }] }, '(string) & (number)'],
    [{ type: 'array', items: { type: 'string' } }, 'readonly (string)[]'],
    [
      { type: 'object', additionalProperties: { type: 'number' } },
      'Readonly<Record<string, number>>',
    ],
    [{}, 'unknown'],
  ])('%j is %s', (schema, type) => {
    expect(typeOf(schema)).toBe(type);
  });

  it('says which fields may be left out and which are personal', () => {
    const type = typeOf({
      type: 'object',
      properties: {
        name: { type: 'string', 'x-personal': true, description: 'As they give it.' },
        age: { type: 'integer' },
      },
      required: ['name'],
    });
    expect(type).toContain('/** Personal data. As they give it. */\nreadonly "name": string;');
    expect(type).toContain('readonly "age"?: number;');
  });

  it('is never a guess', () => {
    expect(() => typeOf({ $ref: '#/a' })).toThrow('"$ref"');
    expect(() => typeOf({ type: 'date' })).toThrow('type date');
  });
});

it('leaves out every route that is not open to API clients', () => {
  const answer = { '200': {} };
  const file = generated({
    paths: {
      '/open': { get: { responses: answer, 'x-api-client': { carries: 'nothing personal' } } },
      '/closed': { get: { responses: answer } },
    },
  });
  expect(file).toContain('GET /open');
  expect(file).not.toContain('/closed');
});
