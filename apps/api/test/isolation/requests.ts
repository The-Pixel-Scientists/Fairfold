// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Makes a request a route accepts, from the route's own contract, so the
// tenant walk needs no list of requests kept by hand. An id in a body or a
// query is one of the first funder's, by the name it is asked for under. A
// route whose contract asks for more than its schema can say has its request
// in requestsByHand.

import type { RequestBody } from '../../../../packages/domain/src/api/schema-rules.ts';
import type { RouteContract } from '@pixel-scientists/domain/api';
import { z } from 'zod';

/** One of the first funder's ids for a field's name, such as `programmeId`. */
export type IdFor = (name: string) => string;

export interface MadeRequest {
  readonly query?: unknown;
  readonly body?: unknown;
}

/** The fields of a request that its contract's schema cannot say how to fill. */
export type ByHand = (idFor: IdFor) => {
  readonly query?: Readonly<Record<string, unknown>>;
  readonly body?: Readonly<Record<string, unknown>>;
};

type Node = Readonly<Record<string, unknown>>;

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const numberOf = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

/** What a field of this name takes, where its schema cannot say so. */
const KNOWN: Readonly<Record<string, unknown>> = {
  countryCode: 'GB',
  email: 'probe@example.org',
  postcode: 'SW1A 1AA',
  scheme: 'GB-CHC',
  identifier: '1234567',
  closesAt: '2030-02-15T09:00',
  periodEnd: '2030-02-15',
  endOn: '2030-02-15',
  returnedOn: '2026-01-15',
  paidOn: '2026-01-15',
  sortCode: '00-99-01',
  accountNumber: '12345678',
  timeZone: 'Europe/London',
  month: '2026-04',
  year: 2026,
  // What has already happened.
  on: '2026-01-15',
  receivedAt: '2026-01-15T09:00:00Z',
  discoveredAt: '2026-01-15T09:00:00Z',
  becameAwareAt: '2026-01-15T09:00:00Z',
  notifiedAt: '2026-01-15T09:00:00Z',
};

/** Text tried in turn against a field's pattern and lengths. The first that fits is sent. */
const TEXTS = [
  'Probe',
  'probe',
  'f_probe',
  'c_probe',
  's_probe',
  'q_probe',
  'r_probe',
  'custom_probe',
  'probe.probe',
  'probe.probe.probe',
  'probe.example.org',
  'https://probe.example.org',
  'https://probe.example.org/',
  'https://probe.example.org/probe',
  'probe@example.org',
  '2030-01-15',
  '2026-01-15',
  '2030-01-15T09:00',
  '2030-01-15T09:00:00Z',
  '09:00',
  '#112233',
  'GB',
  'GBP',
  '1',
  '2026',
  'count',
  'UHJvYmU=',
  'probe=probe',
  'probe'.repeat(9).slice(0, 43),
  'A probe that is long enough for a field that asks for a sentence or two.',
];

const isId = (node: Node): boolean =>
  node['format'] === 'uuid' ||
  (typeof node['pattern'] === 'string' && /\{8\}-\[0-9a-f/i.test(node['pattern']));

/** Whether a field is an id, or a list of them, that may also be null or left out. */
const namesIds = (node: Node): boolean =>
  isId(node) ||
  listOf(node['anyOf']).some((one) => isNode(one) && isId(one)) ||
  (node['type'] === 'array' && isNode(node['items']) && isId(node['items']));

function textFor(node: Node, name: string, idFor: IdFor): string {
  if (isId(node)) return idFor(name);
  const shortest = numberOf(node['minLength']) ?? 0;
  const longest = numberOf(node['maxLength']) ?? Infinity;
  const patterns = [node, ...listOf(node['allOf']).filter(isNode)].flatMap(({ pattern }) =>
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- the pattern is one of the API's own contracts'
    typeof pattern === 'string' ? [new RegExp(pattern, 'u')] : [],
  );
  const format = z.string();
  const fits = (text: string) =>
    text.length >= shortest &&
    text.length <= longest &&
    patterns.every((pattern) => pattern.test(text)) &&
    format.safeParse(text).success;
  const dated =
    node['format'] === 'date'
      ? '2030-01-15'
      : node['format'] === 'date-time'
        ? '2030-01-15T09:00:00Z'
        : node['format'] === 'email'
          ? 'probe@example.org'
          : node['format'] === 'uri'
            ? 'https://probe.example.org/probe'
            : undefined;
  return dated ?? TEXTS.find(fits) ?? '';
}

/** A value of a plain field's type, to tell a text field from a number of the same name. */
function exampleOf(schema: Node): unknown {
  const types = [schema, ...listOf(schema['anyOf']).filter(isNode)].map(({ type }) => type);
  return types.includes('string') ? '' : types.includes('integer') ? 0 : undefined;
}

/** The least a value can be and still fit its schema, with every id field filled. */
export function valueFor(schema: unknown, name: string, idFor: IdFor): unknown {
  if (!isNode(schema)) return 'Probe';
  if (name in KNOWN && typeof KNOWN[name] === typeof exampleOf(schema)) return KNOWN[name];
  if ('const' in schema) return schema['const'];
  if (Array.isArray(schema['enum'])) return schema['enum'][0];
  const choices = [...listOf(schema['anyOf']), ...listOf(schema['oneOf'])].filter(isNode);
  if (choices.length > 0) {
    // An id where one may be sent: null would name nothing.
    const chosen = choices.find(isId) ?? choices.find(({ type }) => type !== 'null') ?? choices[0];
    return valueFor(chosen, name, idFor);
  }
  const type = Array.isArray(schema['type'])
    ? listOf(schema['type']).find((one) => one !== 'null')
    : schema['type'];
  switch (type) {
    case 'object': {
      const required = new Set(listOf(schema['required']));
      const fields = Object.entries(isNode(schema['properties']) ? schema['properties'] : {});
      return Object.fromEntries(
        fields
          .filter(([field, node]) => required.has(field) || (isNode(node) && namesIds(node)))
          .map(([field, node]) => [field, valueFor(node, field, idFor)]),
      );
    }
    case 'array': {
      const items = Math.max(numberOf(schema['minItems']) ?? 0, 1);
      const singular = name.replace(/Ids$/, 'Id').replace(/s$/, '');
      const one = valueFor(schema['items'], singular, idFor);
      return items === 1 ? [one] : Array.from({ length: items }, () => one);
    }
    case 'integer':
    case 'number':
      return Math.max(
        numberOf(schema['minimum']) ?? 0,
        (numberOf(schema['exclusiveMinimum']) ?? 0) + 1,
      );
    case 'boolean':
      return false;
    case 'null':
      return null;
    case 'string':
      return textFor(schema, name, idFor);
    default:
      return 'Probe';
  }
}

const jsonSchemaOf = (schema: z.ZodType): unknown =>
  z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });

export const isRaw = (body: RequestBody | undefined): boolean =>
  body !== undefined && 'raw' in body;

/**
 * Tries other text where a schema refuses what its JSON Schema could not say:
 * a refinement, such as a day that must be in the past.
 */
function corrected(schema: z.ZodType, value: unknown, idFor: IdFor): unknown {
  let made = structuredClone(value);
  const issues = schema.safeParse(made).error?.issues ?? [];
  for (const { path } of issues) {
    const name = path.findLast((step) => typeof step === 'string') ?? '';
    for (const text of name.endsWith('Id') ? [idFor(name)] : TEXTS) {
      const next = replacedAt(made, path, text);
      const left = schema.safeParse(next).error?.issues ?? [];
      if (left.some((issue) => issue.path.join('.') === path.join('.'))) continue;
      made = next;
      break;
    }
  }
  return made;
}

/** A copy of `value` with the text at `path` replaced, or `value` where there is no text there. */
function replacedAt(value: unknown, path: readonly PropertyKey[], text: string): unknown {
  const [step, ...rest] = path;
  if (step === undefined) return typeof value === 'string' ? text : value;
  if (Array.isArray(value)) {
    return value.map((one, at) => (at === step ? replacedAt(one, rest, text) : (one as unknown)));
  }
  if (!isNode(value) || !(String(step) in value)) return value;
  return { ...value, [String(step)]: replacedAt(value[String(step)], rest, text) };
}

/** The request made from a route's contract, or why its own schema refuses it. */
export function requestFor(
  contract: RouteContract,
  idFor: IdFor,
  byHand?: ByHand,
): { made: MadeRequest; problem: string | null } {
  const made: { query?: unknown; body?: unknown } = {};
  const problems: string[] = [];
  const add = (part: 'query' | 'body', schema: z.ZodType) => {
    const filled = valueFor(jsonSchemaOf(schema), part, idFor);
    const given = byHand?.(idFor)[part];
    const asked =
      given === undefined
        ? filled
        : Object.fromEntries(
            Object.entries({ ...(filled as object), ...given }).filter(
              ([, value]) => value !== undefined,
            ),
          );
    made[part] = corrected(schema, asked, idFor);
    const parsed = schema.safeParse(made[part]);
    if (!parsed.success) {
      problems.push(
        ...parsed.error.issues.map((issue) => `${part}.${issue.path.join('.')}: ${issue.message}`),
      );
    }
  };
  if (contract.query !== undefined) add('query', contract.query);
  if (contract.body !== undefined && !isRaw(contract.body)) add('body', contract.body as z.ZodType);
  return { made, problem: problems.length === 0 ? null : problems.join('; ') };
}
