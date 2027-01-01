// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatMoney } from '@pixel-scientists/domain/platform';
import { readContactGrants } from '@pixel-scientists/domain/platform/subject-access';
import { Link, Notice, WhenLoaded, useCan, useLoad } from '@pixel-scientists/ui';

import { callApi } from '../../api.ts';

const loadGrants = (personId: string) => callApi(readContactGrants, { params: { personId } });

/** The grants an erasure would leave with nobody to write to, and how each finds somebody first (#1127). */
export function LiveGrants({ partyId, name }: { partyId: string; name: string }) {
  const { state, retry } = useLoad(loadGrants, partyId);
  const mayOpen = useCan('grants.applications.read');
  return (
    <WhenLoaded state={state} label="Checking the grants they are the contact for" retry={retry}>
      {({ grants }) =>
        grants.length > 0 && (
          <Notice tone="danger" title={`${name} is the contact for grants that are still open`}>
            <p>
              Hand each one over before you erase them. Afterwards nobody can take their place, and
              Fairfold has nobody to email about it. Agree with the organisation who takes over. A
              colleague shown on the grant under Who is working on this can be made its applicant
              there. If there is none, ask {name} to invite one in the portal.
            </p>
            <ul className="list-disc pl-5">
              {grants.map((grant) => {
                const words = `${grant.individual ? 'A grant in their own name' : grant.grantee}, ${grant.round}`;
                return (
                  <li key={grant.id}>
                    {mayOpen ? <Link to={`/submissions/${grant.id}`}>{words}</Link> : words}
                    {grant.unpaidMinor === 0
                      ? ''
                      : `, with ${formatMoney({ amountMinor: grant.unpaidMinor, currency: grant.currency })} still to pay`}
                    {grant.individual
                      ? '. Nobody else can take this one over.'
                      : grant.hasColleague
                        ? '. A colleague works on it and can take over.'
                        : '. Nobody else works on it yet.'}
                  </li>
                );
              })}
            </ul>
          </Notice>
        )
      }
    </WhenLoaded>
  );
}
