// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { PartyKind } from '@pixel-scientists/party/contracts';
import { Link, Notice, useCan, useLoad } from '@pixel-scientists/ui';

import { listPartyDuplicates } from '../../contracts/index.ts';
import type { DuplicatePair } from '../../contracts/index.ts';
import { PartyLink, usePartyName } from '../labels.tsx';
import { comparePath, DUPLICATES_PATH } from '../paths.ts';
import { matchWords } from './words.ts';

/** How many are named on the record. The rest are on the list of possible duplicates. */
const NAMED = 3;

/** A name that is only similar is too common to raise on every record, and stays on the list. */
const load = async (partyId: string): Promise<DuplicatePair[]> => {
  const { pairs } = await call(listPartyDuplicates, { params: { partyId } });
  return pairs.filter(({ band }) => band !== 'low');
};

/** Read out after "Compare them", so that each link says whom it is about. */
function NameOf({ kind, id }: { kind: PartyKind; id: string }) {
  const name = usePartyName(kind, id);
  return name === null ? null : <span className="sr-only">with {name}</span>;
}

function Pairs({ partyId, kind }: { partyId: string; kind: PartyKind }) {
  const { state } = useLoad(load, partyId);
  const merges = useCan('crm.parties.merge');
  // Nothing to say while it loads, or if it fails: the record itself is what was asked for.
  if (state.status !== 'ready' || state.value.length === 0) return null;
  const more = state.value.length - NAMED;
  return (
    <Notice tone="info" title="There may be another record for this">
      <ul className="flex flex-col gap-1">
        {state.value.slice(0, NAMED).map((pair) => {
          const other = pair.partyId === partyId ? pair.otherPartyId : pair.partyId;
          return (
            <li key={other} className="flex flex-wrap items-baseline gap-x-3">
              <PartyLink kind={kind} id={other} />
              <span>{matchWords(pair.signals)}</span>
              {merges && (
                <Link to={comparePath(kind, pair.partyId, pair.otherPartyId)}>
                  Compare them <NameOf kind={kind} id={other} />
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {(more > 0 || !merges) && (
        <p>
          <Link to={DUPLICATES_PATH}>
            {more > 0 ? 'See the others' : 'See it'} in possible duplicates
          </Link>
        </p>
      )}
    </Notice>
  );
}

/** On a record in use, the others that look like the same organisation or person. */
export function PossibleDuplicates({
  partyId,
  kind,
  status,
}: {
  partyId: string;
  kind: PartyKind;
  status: string;
}) {
  const reviews = useCan('crm.duplicates.review');
  return reviews && status === 'active' ? <Pairs partyId={partyId} kind={kind} /> : null;
}
