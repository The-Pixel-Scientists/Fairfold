// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The registry keys, read once at start-up (ADR 0005, ADR 0031). Each key is
// a secret read as `NAME` or `NAME_FILE`. A key that is not set leaves its
// register off; one that is set badly (both forms, or a file that cannot be
// read) stops start-up with a message that names the variable, never the
// value. ADR 0031 records what has been confirmed for each register and
// what is still to be seen from a lookup with a real key.

import { readSecret, type Env } from '@pixel-scientists/db';

import { registryIds, type Registry } from '../../contracts/index.ts';
import type { RegistryAdapters, RegistryKeys } from './adapters.ts';
import { Secret } from './secret.ts';
import { isDownloaded } from './register-store.ts';

export const CHARITY_COMMISSION_KEY = 'TPS_CHARITY_COMMISSION_API_KEY';
export const COMPANIES_HOUSE_KEY = 'TPS_COMPANIES_HOUSE_API_KEY';

function optionalKey(env: Env, name: string): Secret | undefined {
  return !env[name] && !env[`${name}_FILE`] ? undefined : new Secret(readSecret(env, name));
}

export function readRegistryKeys(env: Env): RegistryKeys {
  return {
    charityCommission: optionalKey(env, CHARITY_COMMISSION_KEY),
    companiesHouse: optionalKey(env, COMPANIES_HOUSE_KEY),
  };
}

/**
 * The registers with no key here, for the start-up report: names only. One
 * read from a download is on once it has loaded, which the database knows.
 */
export const registersOff = (adapters: RegistryAdapters): readonly Registry[] =>
  registryIds.filter((registry) => !isDownloaded(registry) && adapters[registry] === undefined);
