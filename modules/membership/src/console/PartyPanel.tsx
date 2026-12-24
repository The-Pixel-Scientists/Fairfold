// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a person's or an organisation's page in CRM: their membership, to staff
// who may see members. Shown only to those who have ever applied, or look
// after an organisation that has.

import { Link, Panel, Tag, useLoad } from '@pixel-scientists/ui';
import { money } from '@pixel-scientists/ui/tool';

import type { PartyKind } from '../contracts/index.ts';
import { loadParty } from './loaders.ts';
import { memberPath } from './paths.ts';
import { nameOf, standingWords, termWords } from './words.ts';

function MembershipPanel({ kind, id }: { kind: PartyKind; id: string }) {
  const { state } = useLoad(loadParty, `${kind} ${id}`);
  if (state.status !== 'ready' || state.value.members.length === 0) return null;
  const { members, currency } = state.value;
  return (
    <Panel title="Membership">
      <ul className="flex flex-col divide-y divide-divider">
        {members.map((member) => {
          const { label, tone } = standingWords[member.standing];
          const own = member.party.id === id;
          return (
            <li
              key={member.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-body"
            >
              <span className="flex min-w-0 flex-col">
                <Link to={memberPath(member.id)}>
                  {own ? member.grade.name : `${nameOf(member.party)}, ${member.grade.name}`}
                </Link>
                <span className="text-sm text-muted">
                  {[
                    ...(own ? [] : ['They look after this membership']),
                    termWords(member),
                    ...(member.owedMinor === 0
                      ? []
                      : [`${money(member.owedMinor, currency)} to pay`]),
                  ].join(', ')}
                </span>
              </span>
              <Tag tone={tone}>{label}</Tag>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export function PersonMembershipPanel({ personId }: { personId: string }) {
  return <MembershipPanel kind="person" id={personId} />;
}

export function OrganisationMembershipPanel({ organisationId }: { organisationId: string }) {
  return <MembershipPanel kind="organisation" id={organisationId} />;
}
