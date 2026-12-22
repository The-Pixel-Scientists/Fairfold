// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where an operator says open grants data comes from (ADR 0086), in
// TPS_OPEN_GRANTS_SOURCES as a JSON list. A setting that is wrong stops
// start-up, saying which source and why, so a licence that does not allow
// this use is caught before anything is fetched.

import { type Env } from '@pixel-scientists/db';
import { z } from 'zod';

export const SOURCES = 'TPS_OPEN_GRANTS_SOURCES';

const words = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value));

/** Creative Commons marks a licence that forbids sale (nc) or changed copies (nd) in its address. */
const FORBIDS = /\/(?:[a-z]+-)*(?:nc|nd)(?:-[a-z]+)*\//i;

const address = z
  .string()
  .max(500)
  .refine((value) => {
    const url = URL.parse(value);
    return url?.protocol === 'https:' && url.username === '' && url.password === '';
  });

const sourceSchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  title: words(200),
  url: address,
  format: z.enum(['json', 'csv']),
  licence: words(200),
  licenceUrl: z
    .string()
    .max(500)
    .regex(/^https?:\/\/\S+$/),
  credit: words(500),
  /** The first award date to keep. */
  since: z.iso.date().optional(),
});

/** One place open grants data comes from. */
export interface GrantsSource extends Omit<z.infer<typeof sourceSchema>, 'url'> {
  readonly url: URL;
}

const MAX_SOURCES = 20;

/** The operator's sources in order, or none where the setting is empty. */
export function readSources(env: Env): readonly GrantsSource[] {
  const text = env[SOURCES];
  if (text === undefined || text.trim() === '') return [];
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    throw new Error(`${SOURCES} must be a JSON list of sources.`);
  }
  if (!Array.isArray(list) || list.length > MAX_SOURCES) {
    throw new Error(`${SOURCES} must be a JSON list of up to ${String(MAX_SOURCES)} sources.`);
  }
  const keys = new Set<string>();
  return list.map((item: unknown, index) => {
    const which = `${SOURCES}: source ${String(index + 1)}`;
    const parsed = sourceSchema.safeParse(item);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      throw new Error(
        field === undefined
          ? `${which} must have a key, title, url, format, licence, licenceUrl and credit.`
          : `${which} has a ${String(field)} that is missing or not valid.`,
      );
    }
    if (FORBIDS.test(parsed.data.licenceUrl)) {
      throw new Error(`${which} has a licence that forbids commercial use or changed copies.`);
    }
    if (keys.has(parsed.data.key)) throw new Error(`${which} has a key another source has.`);
    keys.add(parsed.data.key);
    return { ...parsed.data, url: new URL(parsed.data.url) };
  });
}
