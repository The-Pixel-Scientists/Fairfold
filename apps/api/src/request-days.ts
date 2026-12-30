// SPDX-License-Identifier: AGPL-3.0-or-later
//
// No request asks to keep a day before the year 1000, on any route. A
// browser's date box makes the year 26 of a year typed short, and a route
// whose contract says only "a date" would keep it. A filter may name any
// day the database can read, which leaves out the year 0: that one used to
// reach the database and come back as "something went wrong". A contract
// can hold a field to less (`enteredDay`), and this is the floor under
// every one of them, new routes included: the check is made from the
// route's own schema when the route is registered, so nobody has to
// remember it.
//
// From a body or query schema it takes the names of the fields that hold a
// day or a moment, wherever they are in it. A request that passed its
// schema is then read for those names, and a value before the floor is
// refused as that field's own problem, in the words a date that is no date
// gets (request-guards.ts makes the check). A field made by `restatedDay`
// is left to its handler: it may send back a day stored before any of this. There is no ceiling: 31
// December 2999 is how some records say "for ever", and a route that wants
// nothing in the future says so itself.

import { EARLIEST_ANY_DAY, isRestatedDay } from '@pixel-scientists/domain/platform';

interface Definition {
  readonly type?: unknown;
  readonly format?: unknown;
  readonly [key: string]: unknown;
}

function definitionOf(schema: unknown): Definition | undefined {
  if (typeof schema !== 'object' || schema === null) return undefined;
  const inner = (schema as { readonly _zod?: { readonly def?: Definition } })._zod;
  return inner?.def;
}

/** What wraps a field without changing what it holds. */
const WRAPPERS: ReadonlySet<unknown> = new Set([
  'optional',
  'nullable',
  'default',
  'prefault',
  'nonoptional',
  'readonly',
  'catch',
]);

/** The schema a lazy one stands for. */
function behind(definition: Definition): unknown {
  const getter = definition['getter'];
  return typeof getter === 'function' ? (getter as () => unknown)() : undefined;
}

/** Whether a field holds a day or a moment: by itself, in a list, or as one of several things it may be. */
function holdsDay(schema: unknown, depth = 0): boolean {
  const definition = definitionOf(schema);
  if (definition === undefined || depth > 8) return false;
  const { type } = definition;
  if (type === 'string') {
    // A day that restates what is stored is its handler's to check, where it is new or changed.
    if (isRestatedDay(schema)) return false;
    return definition.format === 'date' || definition.format === 'datetime';
  }
  if (WRAPPERS.has(type)) return holdsDay(definition['innerType'], depth + 1);
  if (type === 'array') return holdsDay(definition['element'], depth + 1);
  if (type === 'pipe') return holdsDay(definition['in'], depth + 1);
  if (type === 'lazy') return holdsDay(behind(definition), depth + 1);
  if (type === 'union') {
    const options = definition['options'];
    return Array.isArray(options) && options.some((option) => holdsDay(option, depth + 1));
  }
  return false;
}

function collect(schema: unknown, names: Set<string>, seen: Set<unknown>): void {
  const definition = definitionOf(schema);
  if (definition === undefined || seen.has(schema)) return;
  seen.add(schema);
  if (definition.type === 'lazy') {
    collect(behind(definition), names, seen);
    return;
  }
  const shape = definition.type === 'object' ? definition['shape'] : undefined;
  if (typeof shape === 'object' && shape !== null) {
    for (const [name, field] of Object.entries(shape)) {
      if (holdsDay(field)) names.add(name);
      collect(field, names, seen);
    }
  }
  // Whatever else it is made of: what it wraps, lists, joins or chooses between.
  for (const part of Object.values(definition)) {
    for (const inner of Array.isArray(part) ? part : [part]) collect(inner, names, seen);
  }
}

/** The names of the fields of a schema that hold a day or a moment, at any depth. */
export function dayFields(schema: unknown): ReadonlySet<string> {
  const names = new Set<string>();
  collect(schema, names, new Set());
  return names;
}

export interface StrayDay {
  readonly path: readonly string[];
  readonly format: 'date' | 'datetime';
}

const DAY = /^\d{4}-\d{2}-\d{2}(?:$|T)/;
/** Enough to say what is wrong; the rest of a long list adds nothing. */
const MOST = 20;

interface Reading {
  readonly names: ReadonlySet<string>;
  readonly earliest: string;
  readonly found: StrayDay[];
}

function strayIn(value: unknown, path: readonly string[], { earliest, found }: Reading): void {
  if (typeof value !== 'string' || !DAY.test(value) || value.slice(0, 10) >= earliest) return;
  found.push({ path, format: value.length === 10 ? 'date' : 'datetime' });
}

function read(value: unknown, path: readonly string[], reading: Reading): void {
  if (reading.found.length >= MOST || typeof value !== 'object' || value === null) return;
  if (ArrayBuffer.isView(value)) return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      read(item, [...path, String(index)], reading);
    });
    return;
  }
  for (const [name, inner] of Object.entries(value)) {
    const here = [...path, name];
    if (reading.names.has(name)) {
      if (Array.isArray(inner)) {
        inner.forEach((item, index) => {
          strayIn(item, [...here, String(index)], reading);
        });
      } else {
        strayIn(inner, here, reading);
      }
    }
    read(inner, here, reading);
  }
}

/** The days and moments in `value`, under those names, that are before `earliest`. */
export function strayDays(
  value: unknown,
  names: ReadonlySet<string>,
  earliest: string = EARLIEST_ANY_DAY,
): StrayDay[] {
  const reading: Reading = { names, earliest, found: [] };
  read(value, [], reading);
  return reading.found.slice(0, MOST);
}
