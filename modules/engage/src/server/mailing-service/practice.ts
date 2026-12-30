// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A practice service: a made-up one that takes everyone it is sent and calls
// nowhere. A funder tries the link out with it, and the demo runs on it. It
// keeps nothing, so what it says of a person follows from whether Fairfold
// sent them before.

import type { AudienceClient, ServiceClient } from './client.ts';

const done = () => Promise.resolve();

const audience: AudienceClient = {
  find: (_externalId, sent) =>
    Promise.resolve(
      sent
        ? {
            standing: 'subscribed',
            firstName: '',
            lastName: '',
            tags: [],
            leftAt: null,
            changedAt: null,
          }
        : null,
    ),
  add: () => Promise.resolve(true),
  rename: done,
  tag: done,
  unsubscribe: done,
  archive: done,
  erase: done,
  leftSince: () => Promise.resolve({ changes: [], next: null }),
};

export const practiceClient = (md5: (words: string) => string): ServiceClient => ({
  account: () => Promise.resolve({ name: 'Practice account' }),
  audiences: () =>
    Promise.resolve([
      { id: 'practice-newsletter', name: 'Newsletter', people: 0 },
      { id: 'practice-supporters', name: 'Supporters', people: 0 },
    ]),
  idOf: (email) => `practice-${md5(email.trim().toLowerCase())}`,
  audience: () => audience,
});
