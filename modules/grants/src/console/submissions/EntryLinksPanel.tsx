// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a submission connects to the organisation's others in the programme
// (#194): the expression of interest it follows, the full application that
// followed it, and the earlier application it resubmits. Shows nothing when
// there are none, or when they cannot be read.

import { call } from '@pixel-scientists/domain/api';
import { Link, Panel, useLoad } from '@pixel-scientists/ui';

import { getEntryLinks } from '../../contracts/index.ts';
import type { EntryLinks } from '../../contracts/index.ts';
import { submissionPath } from './paths.ts';

const loadLinks = (submissionId: string) => call(getEntryLinks, { params: { submissionId } });

type Linked = NonNullable<EntryLinks['interest']>;

function Item({ term, linked }: { term: string; linked: Linked | null }) {
  if (linked === null) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm font-medium text-muted">{term}</dt>
      <dd className="text-body text-ink">
        <Link to={submissionPath(linked.id)}>{linked.round.title}</Link>
        {linked.outcome !== null && <span className="text-muted"> ({linked.outcome})</span>}
      </dd>
    </div>
  );
}

export function EntryLinksPanel({ submissionId }: { submissionId: string }) {
  const { state } = useLoad(loadLinks, submissionId);
  if (state.status !== 'ready') return null;
  const { interest, followedBy, resubmissionOf } = state.value;
  if (interest === null && followedBy === null && resubmissionOf === null) return null;
  return (
    <Panel title="In this programme">
      <dl className="flex flex-col gap-3">
        <Item term="Follows the expression of interest" linked={interest} />
        <Item term="Followed by the full application" linked={followedBy} />
        <Item term="Applies again after" linked={resubmissionOf} />
      </dl>
    </Panel>
  );
}
