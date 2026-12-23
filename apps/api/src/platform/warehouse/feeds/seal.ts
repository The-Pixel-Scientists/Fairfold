// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A warehouse feed's credential (ADR 0061): a BigQuery service account key
// or a PostgreSQL password, sealed as every credential Fairfold reads back
// is (platform/credentials.ts), under the server's warehouse secret and
// bound to its tenant and feed.

import type { VersionedSecrets } from '../../../config.ts';
import * as credentials from '../../credentials.ts';

export type FeedKeys = credentials.CredentialKeys;

/** A sealing key for each version of the server's warehouse secret. */
export const feedKeys = (secrets: VersionedSecrets): FeedKeys =>
  credentials.credentialKeys(secrets, 'tps-warehouse-feed-credential');

export interface FeedPlace {
  readonly tenantId: string;
  readonly feedId: string;
}

const placeOf = ({ tenantId, feedId }: FeedPlace): credentials.CredentialPlace => ({
  table: 'app.warehouse_feed',
  rowId: feedId,
  tenantId,
});

export const sealCredential = (keys: FeedKeys, place: FeedPlace, credential: string) =>
  credentials.sealCredential(keys, placeOf(place), credential);

/** The credential sealed for `place`. Throws if it was sealed for anywhere else. */
export const openCredential = (
  keys: FeedKeys,
  place: FeedPlace,
  sealed: Buffer,
  keyVersion: number,
): string => credentials.openCredential(keys, placeOf(place), sealed, keyVersion);
