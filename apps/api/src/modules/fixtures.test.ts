// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The console and portal tests answer some tools' pages from test/fixtures. Each
// answer is checked here against the route it stands for, so a contract cannot
// change and leave those tests passing on a shape the API no longer sends.

import { readFileSync } from 'node:fs';

import * as membership from '@pixel-scientists/membership/contracts';
import * as people from '@pixel-scientists/people/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const routeSchema = z.object({
  method: z.string(),
  path: z.string(),
  responses: z.object({ 200: z.instanceof(z.ZodType) }),
});

const routes = Object.values({ ...membership, ...people }).flatMap((value) => {
  const route = routeSchema.safeParse(value);
  return route.success ? [route.data] : [];
});

/** Whether a path is one a route's pattern names, part by part. */
const answersAt = (pattern: string, path: string): boolean => {
  const [wanted, given] = [pattern.split('/'), path.split('/')];
  return (
    wanted.length === given.length &&
    wanted.every((part, index) => part.startsWith(':') || part === given[index])
  );
};

const schemaOf = (key: string): z.ZodType | undefined => {
  const [method, path = ''] = key.split(' ');
  // A fixed path first, so /candidates/:candidateId does not answer for a longer or a named one.
  const matching = routes
    .filter((route) => route.method === method)
    .filter(({ path: pattern }) => answersAt(pattern, path))
    .toSorted((a, b) => a.path.split(':').length - b.path.split(':').length);
  return matching[0]?.responses[200];
};

describe.each([
  ['membership', 'console'],
  ['membership', 'portal'],
  ['people', 'console'],
  ['people', 'portal'],
])('the %s answers in the %s', (tool, app) => {
  const answers = JSON.parse(
    readFileSync(new URL(`../../../../test/fixtures/${tool}/${app}.json`, import.meta.url), 'utf8'),
  ) as Record<string, unknown>;

  it.each(Object.keys(answers))('%s is what its route answers', (key) => {
    const schema = schemaOf(key);
    expect(schema).toBeDefined();
    expect(schema?.parse(answers[key])).toEqual(answers[key]);
  });
});
