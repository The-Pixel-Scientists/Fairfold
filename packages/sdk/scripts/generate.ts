// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writes src/generated/api.ts: the types of every route an API client may
// call and of every event a webhook may send, from the API's own OpenAPI
// document (apps/api/openapi.json) and nothing else.
//
//   pnpm --filter @pixel-scientists/sdk generate
//
// generate.test.ts fails while the committed file differs from what this
// writes, so the package cannot fall behind the API.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { format, resolveConfig } from 'prettier';

/** The parts of JSON Schema the document uses. Anything else stops the script. */
interface Schema {
  readonly [keyword: string]: unknown;
  readonly type?: string | readonly string[];
  readonly description?: string;
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly anyOf?: readonly Schema[];
  readonly oneOf?: readonly Schema[];
  readonly allOf?: readonly Schema[];
  readonly items?: Schema;
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | Schema;
}

interface Media {
  readonly content?: Readonly<Record<string, { readonly schema?: Schema }>>;
}

interface Operation {
  readonly summary?: string;
  readonly parameters?: readonly {
    readonly name: string;
    readonly in: string;
    readonly required?: boolean;
    readonly schema: Schema;
  }[];
  readonly requestBody?: Media;
  readonly responses: Readonly<Record<string, Media>>;
  readonly 'x-api-client'?: { readonly carries: string };
}

export interface ApiDocument {
  readonly paths: Readonly<Record<string, Readonly<Record<string, Operation>>>>;
  readonly webhooks?: Readonly<Record<string, { readonly post: Operation }>>;
}

const DOCUMENT = new URL('../../../apps/api/openapi.json', import.meta.url);
export const GENERATED = new URL('../src/generated/api.ts', import.meta.url);

/** The API's mark for personal data, passed on as a comment on the field. */
const PERSONAL = 'x-personal';

/** Keywords that narrow a value beyond what a type can say. */
const CHECKS = new Set([
  'type',
  'description',
  'title',
  'default',
  'format',
  'pattern',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minItems',
  'maxItems',
  'uniqueItems',
  'propertyNames',
  PERSONAL,
]);
const SHAPES = new Set([
  'enum',
  'const',
  'anyOf',
  'oneOf',
  'allOf',
  'items',
  'properties',
  'required',
  'additionalProperties',
]);

const PLAIN: Readonly<Record<string, string>> = {
  string: 'string',
  number: 'number',
  integer: 'number',
  boolean: 'boolean',
  null: 'null',
};

const quoted = (value: unknown): string => JSON.stringify(value);

const comment = (text: string | undefined): string =>
  text === undefined ? '' : `/** ${text.replaceAll('*/', '* /')} */\n`;

const fieldComment = (schema: Schema): string =>
  comment(
    schema[PERSONAL] === true
      ? ['Personal data.', schema.description].filter(Boolean).join(' ')
      : schema.description,
  );

/** The TypeScript type of a schema. */
export function typeOf(schema: Schema): string {
  for (const keyword of Object.keys(schema)) {
    if (!CHECKS.has(keyword) && !SHAPES.has(keyword)) {
      throw new Error(
        `The API document uses "${keyword}", which generate.ts cannot turn into a type.`,
      );
    }
  }
  if (schema.const !== undefined) return quoted(schema.const);
  if (schema.enum !== undefined) return schema.enum.map(quoted).join(' | ');
  const either = schema.anyOf ?? schema.oneOf;
  if (either !== undefined) return either.map((one) => `(${typeOf(one)})`).join(' | ');
  if (schema.allOf !== undefined) return schema.allOf.map((one) => `(${typeOf(one)})`).join(' & ');
  if (Array.isArray(schema.type)) {
    return schema.type.map((type: string) => `(${typeOf({ ...schema, type })})`).join(' | ');
  }
  if (schema.type === 'array') return `readonly (${typeOf(schema.items ?? {})})[]`;
  if (schema.type === 'object') return objectType(schema);
  if (schema.type === undefined) return 'unknown';
  const plain = PLAIN[String(schema.type)];
  if (plain === undefined) {
    throw new Error(`The API document has a value of type ${String(schema.type)}.`);
  }
  return plain;
}

function objectType({ properties, required = [], additionalProperties }: Schema): string {
  const rest = typeof additionalProperties === 'object' ? typeOf(additionalProperties) : 'unknown';
  if (properties === undefined) return `Readonly<Record<string, ${rest}>>`;
  const fields = Object.entries(properties).map(
    ([name, schema]) =>
      `${fieldComment(schema)}readonly ${quoted(name)}${required.includes(name) ? '' : '?'}: ${typeOf(schema)};`,
  );
  return `{ ${fields.join('\n')} }`;
}

const JSON_BODY = 'application/json';

const bodyOf = (media: Media | undefined): Schema | undefined =>
  media?.content?.[JSON_BODY]?.schema;

/** The parameters of one kind, as an object type, or undefined when there are none. */
function parametersOf({ parameters = [] }: Operation, kind: string): string | undefined {
  const found = parameters.filter((parameter) => parameter.in === kind);
  if (found.length === 0) return undefined;
  return objectType({
    properties: Object.fromEntries(found.map(({ name, schema }) => [name, schema])),
    required: found.filter(({ required }) => required === true).map(({ name }) => name),
  });
}

const sendsKey = ({ parameters = [] }: Operation): boolean =>
  parameters.some(({ name }) => name === 'idempotency-key');

function routeType(method: string, path: string, operation: Operation): string {
  const [status, response] =
    Object.entries(operation.responses).find(([code]) => code.startsWith('2')) ?? [];
  if (status === undefined) throw new Error(`${method} ${path} documents no answer.`);
  const answer = bodyOf(response);
  const body = bodyOf(operation.requestBody);
  return `${comment(operation.summary)}${quoted(`${method} ${path}`)}: {
    params: ${parametersOf(operation, 'path') ?? 'undefined'};
    query: ${parametersOf(operation, 'query') ?? 'undefined'};
    body: ${body === undefined ? 'undefined' : typeOf(body)};
    answer: ${answer === undefined ? 'undefined' : typeOf(answer)};
  };`;
}

/** The whole generated file, before formatting. */
export function generated(document: ApiDocument): string {
  const routes = Object.entries(document.paths).flatMap(([path, operations]) =>
    Object.entries(operations)
      .filter(([, operation]) => operation['x-api-client'] !== undefined)
      .map(([method, operation]) => ({ method: method.toUpperCase(), path, operation })),
  );
  const keyed = routes
    .filter(({ operation }) => sendsKey(operation))
    .map(({ method, path }) => `${method} ${path}`);
  const events = Object.entries(document.webhooks ?? {}).map(
    ([name, { post }]) =>
      `${comment(post.summary)}${quoted(name)}: ${typeOf(bodyOf(post.requestBody) ?? {})};`,
  );
  return `// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Made by scripts/generate.ts from apps/api/openapi.json. Do not edit.

/* eslint-disable @typescript-eslint/no-redundant-type-constituents -- A field that takes one of Fairfold's own values or the funder's lists both. */

/** Every route an API client may call: what it takes, and what it answers. */
export interface Routes {
${routes.map(({ method, path, operation }) => routeType(method, path, operation)).join('\n')}
}

/** Every event a webhook may send, by name, with the whole message. */
export interface WebhookEvents {
${events.join('\n')}
}

/** The routes that change a record, which take an \`Idempotency-Key\`. No other does. */
export const keyedRoutes: ReadonlySet<string> = new Set(${JSON.stringify(keyed)});
`;
}

/** The file as it should be committed. */
export async function generatedFile(): Promise<string> {
  const document = JSON.parse(readFileSync(DOCUMENT, 'utf8')) as ApiDocument;
  const path = fileURLToPath(GENERATED);
  return format(generated(document), { ...(await resolveConfig(path)), filepath: path });
}

if (import.meta.main) writeFileSync(GENERATED, await generatedFile());
