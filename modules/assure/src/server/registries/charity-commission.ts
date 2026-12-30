// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Charity Commission for England and Wales (ADR 0031): the Register of
// Charities API, one charity per request, with the key in the
// Ocp-Apim-Subscription-Key header. The path and the field names are the
// ones in the Commission's own data definition for GetAllCharityDetailsV2
// (version 1.2, read 29 December 2026): `reg_status` is "R" for a
// registered charity and "RM" for a removed one, and the last accounts end
// on `latest_acc_fin_year_end_date`. Live answers read on 30 December 2026
// agree: dates come as 2026-03-31T00:00:00, a number nobody has is a 404 and
// a wrong key a 401. No answer states a rate limit. A change to any of those
// belongs in this file alone.

import { MAX_OFFICERS, type LookupOutcome, type RegistryAdapter } from '../../contracts/index.ts';
import { day, flag, list, parsed, pence, raw, refuse, required, text } from './parse.ts';
import type { Secret } from './secret.ts';
import { finish, isIdentifier, type Transport } from './transport.ts';

const HOST = 'https://api.charitycommission.gov.uk';

// The register's codes, and the words in case an answer spells them out.
const statuses: Readonly<Record<string, 'registered' | 'removed'>> = {
  r: 'registered',
  rm: 'removed',
  registered: 'registered',
  removed: 'removed',
};

/** On the register, but in a state somebody should read about there first. */
const troubles = ['insolvent', 'in_administration', 'interim_manager_ind'];

export const charityUrl = (identifier: string): string =>
  `${HOST}/register/api/allcharitydetailsV2/${encodeURIComponent(identifier)}/0`;

/** The register's entry as the contract's result, or refused. Exported for the tests. */
export function normaliseCharity(body: unknown, identifier: string, at: Date): LookupOutcome {
  return parsed(() => {
    const entry = raw(body);
    const number = entry['reg_charity_number'];
    if (String(number) !== identifier) refuse();
    const lines = [
      'address_line_one',
      'address_line_two',
      'address_line_three',
      'address_line_four',
      'address_line_five',
    ].flatMap((key) => text(entry, key, 200) ?? []);
    const postcode = text(entry, 'address_post_code', 16);
    const [first, ...rest] = lines;
    const town = rest.pop();
    const status = statuses[required(entry, 'reg_status', 40).toLowerCase()] ?? 'other';
    const troubled = troubles.some((key) => flag(entry, key) === true);
    const periodEnd = day(entry, 'latest_acc_fin_year_end_date');
    const money = (key: string) => {
      const amountMinor = pence(entry, key);
      return amountMinor === null ? null : { amountMinor, currency: 'GBP' as const };
    };
    return finish(
      {
        registry: 'charity_commission',
        identifier,
        status: status === 'registered' && troubled ? 'other' : status,
        registeredName: required(entry, 'charity_name', 300),
        registeredAddress:
          first === undefined || town === undefined || postcode === null
            ? null
            : {
                line1: first,
                line2: rest.length > 0 ? rest.join(', ') : null,
                town,
                postcode,
                countryCode: 'GB',
              },
        registeredOn: day(entry, 'date_of_registration'),
        removedOn: day(entry, 'date_of_removal'),
        accounts:
          periodEnd === null
            ? null
            : {
                periodEnd,
                income: money('latest_income'),
                expenditure: money('latest_expenditure'),
              },
        // The register's `reporting_status` could fill this, but a snapshot keeps
        // "accounts overdue" for Companies House alone (migration 0054).
        accountsOverdue: null,
        officers: list(entry, 'trustee_names', MAX_OFFICERS).flatMap((trustee) => {
          const name = text(trustee, 'trustee_name', 200);
          return name === null ? [] : [{ name, role: 'trustee' as const }];
        }),
      },
      at,
    );
  });
}

export function charityCommission(key: Secret, transport: Transport): RegistryAdapter {
  return {
    registry: 'charity_commission',
    async lookUp(identifier) {
      if (!isIdentifier('charity_commission', identifier)) {
        return { ok: false, failure: 'not_found' };
      }
      const fetched = await transport.get(charityUrl(identifier), {
        'Ocp-Apim-Subscription-Key': key.reveal(),
      });
      return fetched.ok
        ? normaliseCharity(fetched.body, identifier, transport.now())
        : { ok: false, failure: fetched.failure };
    },
  };
}
