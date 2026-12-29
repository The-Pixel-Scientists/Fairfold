// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The validator every route is given: the route's own schema, and then
// what holds for every request whatever its schema says. No text holds
// the null character (request-text.ts), and no day is before the first
// one a request may carry (request-days.ts). Both are checked on what
// passed the schema, and a failure has the shape of the schema's own, so
// it is answered as one: a 400 that names the field
// (validation-problems.ts).

import { EARLIEST_ANY_DAY, EARLIEST_FILTER_DAY, messages } from '@pixel-scientists/domain/platform';
import type { FastifySchemaValidationError } from 'fastify';
import { validatorCompiler } from 'fastify-type-provider-zod';

import { dayFields, strayDays } from './request-days.ts';
import { unkeepableText } from './request-text.ts';

interface Checked {
  error?: Error | FastifySchemaValidationError[];
  value?: unknown;
}

const problem = (
  path: readonly string[],
  keyword: string,
  message: string,
  params: Record<string, unknown> = {},
): FastifySchemaValidationError => ({
  keyword,
  instancePath: `/${path.join('/')}`,
  schemaPath: `#/${path.join('/')}/${keyword}`,
  message,
  params,
});

export const guardedValidator: typeof validatorCompiler = (route) => {
  const validate = validatorCompiler(route) as (data: unknown) => Checked;
  const part = route.httpPart;
  if (part !== 'body' && part !== 'querystring' && part !== 'params') return validate;
  // A path holds ids and names, never a day.
  const days = part === 'params' ? new Set<string>() : dayFields(route.schema);
  const earliest = part === 'body' ? EARLIEST_ANY_DAY : EARLIEST_FILTER_DAY;
  return (data: unknown): Checked => {
    const result = validate(data);
    if (result.error !== undefined) return result;
    const problems = [
      ...unkeepableText(result.value).map((path) => problem(path, 'custom', messages.notValid)),
      ...(days.size === 0 ? [] : strayDays(result.value, days, earliest)).map(({ path, format }) =>
        problem(path, 'invalid_format', messages.enterValidDate, { format }),
      ),
    ];
    return problems.length === 0 ? result : { error: problems };
  };
};
