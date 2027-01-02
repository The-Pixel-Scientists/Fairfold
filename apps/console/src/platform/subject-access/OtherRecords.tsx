// SPDX-License-Identifier: AGPL-3.0-or-later

import { listSamePersonRecords } from '@pixel-scientists/party/contracts';
import { Link, SamePersonRecords } from '@pixel-scientists/ui';

import { callApi } from '../../api.ts';
import { personPath } from './paths.ts';

const load = (personId: string) => callApi(listSamePersonRecords, { params: { personId } });

/** Other records that may be this person's, each opening where it can be exported or erased too. */
export function OtherRecords({
  partyId,
  before,
}: {
  partyId: string;
  before: 'erasure' | 'either';
}) {
  return (
    <SamePersonRecords
      personId={partyId}
      load={load}
      before={before}
      link={(id, name) => <Link to={personPath(id)}>{name}</Link>}
    />
  );
}
