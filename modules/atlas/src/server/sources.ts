// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where an operator says open grants data comes from (ADR 0086), in
// TPS_OPEN_GRANTS_SOURCES as a JSON list. A setting that is wrong stops
// start-up, saying which source and why, so a licence that does not allow
// this use is caught before anything is fetched.

import { type Env } from '@pixel-scientists/db';

import { sourceSettingSchema, type SourceSetting } from '../contracts/index.ts';

export const SOURCES = 'TPS_OPEN_GRANTS_SOURCES';

/** Creative Commons marks a licence that forbids sale (nc) or changed copies (nd) in its address. */
const FORBIDS = /\/(?:[a-z]+-)*(?:nc|nd)(?:-[a-z]+)*\//i;

/** One place open grants data comes from. */
export interface GrantsSource extends Omit<SourceSetting, 'url'> {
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
    const parsed = sourceSettingSchema.safeParse(item);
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
