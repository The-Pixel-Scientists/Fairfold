// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Before a person's data is exported or erased: the other records that may be
// theirs (#1227). Only the record chosen and those merged into it are reached,
// so staff are told of the rest, and decide. Nothing is ticked, merged or
// blocked for them, since two people can share a mailbox or a name.

import type { ReactNode } from 'react';

import { Button } from '../Button.tsx';
import { useLoad } from '../data/index.ts';
import { Notice } from '../layout/Notice.tsx';

export interface SamePersonFound {
  readonly records: readonly {
    readonly id: string;
    readonly name: string;
    readonly sameEmail: boolean;
    readonly sameName: boolean;
  }[];
  readonly more: boolean;
}

export interface SamePersonRecordsProps {
  personId: string;
  load: (personId: string) => Promise<SamePersonFound>;
  /** What is about to happen to the record chosen. */
  before: 'export' | 'erasure' | 'either';
  /** A record's name, as a link to it where the reader may open it. */
  link: (id: string, name: string) => ReactNode;
}

const advice: Record<SamePersonRecordsProps['before'], string> = {
  export:
    'An export holds this record only. If one of these is the same person, merge the two first or export both.',
  erasure:
    'An erasure reaches this record only. If one of these is the same person, merge the two first or erase both.',
  either:
    'An export or an erasure reaches this record only. If one of these is the same person, merge the two first or do the same for both.',
};

const why = ({ sameEmail, sameName }: SamePersonFound['records'][number]) =>
  sameEmail && sameName
    ? 'Same email address and name'
    : sameEmail
      ? 'Same email address'
      : 'Same name';

export function SamePersonRecords({ personId, load, before, link }: SamePersonRecordsProps) {
  const { state, retry } = useLoad(load, personId);
  if (state.status === 'loading') return null;
  if (state.status !== 'ready') {
    return (
      <Notice
        tone="warning"
        title="We could not check for other records of this person"
        action={<Button onClick={retry}>Check again</Button>}
      >
        <p>They may have another with the same email address or name.</p>
      </Notice>
    );
  }
  const { records, more } = state.value;
  if (records.length === 0) return null;
  return (
    <Notice tone="warning" title="They may have another record with you">
      <p>{advice[before]} Two people can share an email address or a name, so check first.</p>
      <ul className="list-disc pl-5">
        {records.map((record) => (
          <li key={record.id}>
            {link(record.id, record.name)}: {why(record).toLowerCase()}
          </li>
        ))}
      </ul>
      {more && <p>There are more than these. Search for the person to see them all.</p>}
    </Notice>
  );
}
