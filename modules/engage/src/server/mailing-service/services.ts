// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The mailing services Fairfold can link to (ADR 0131), each by the key it
// has in the contracts. Another service is one more entry here and an
// adapter that answers `ServiceClient`.

import { ServiceFailure, type OpenService } from './client.ts';
import { mailchimpClient } from './mailchimp.ts';
import { practiceClient } from './practice.ts';

/**
 * Opens a service, whose calls go out through `fetch`. `md5` answers the
 * hexadecimal MD5 of some words, which only names a contact and protects nothing.
 */
export const openServices =
  (fetch: typeof globalThis.fetch, md5: (words: string) => string): OpenService =>
  (service, key) => {
    if (service === 'practice') return practiceClient(md5);
    if (key === null) throw ServiceFailure.stops('no_key');
    return mailchimpClient({ key, fetch, md5 });
  };
