// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a grant's page in Grants: the funds it is paid from, with a way to
// choose them. Shown once the applicant has been told of the award, which
// is when Fund Accounting first knows of it.

import { buttonClassName, Link, Panel, Tag, useCan, useLoad } from '@pixel-scientists/ui';

import { useStateLabels } from '../contracts/index.ts';
import { loadAward } from './loaders.ts';
import { awardFundsPath, fundPath } from './paths.ts';
import { money, useStateTones } from './words.ts';

export function AwardFundsPanel({ submissionId }: { submissionId: string }) {
  const { state } = useLoad(loadAward, submissionId);
  const canChange = useCan('funds.uses.manage');
  if (state.status !== 'ready') return null;
  const award = state.value;
  const choose = canChange && !award.closed;
  return (
    <Panel
      title="Paid from"
      actions={
        <Link to={awardFundsPath(award.id)} className={choose ? buttonClassName() : undefined}>
          {choose ? 'Choose its funds' : 'See its funds'}
        </Link>
      }
    >
      <div className="flex flex-col items-start gap-3">
        {award.state !== 'matched' && (
          <Tag tone={useStateTones[award.state]}>{useStateLabels[award.state]}</Tag>
        )}
        {award.funds.length === 0 ? (
          <p className="text-body text-muted">No fund has been chosen for this award yet.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-body text-ink">
            {award.funds.map((share) => (
              <li key={share.fundId}>
                <Link to={fundPath(share.fundId)}>{share.fundName}</Link>{' '}
                <span className="text-muted">{money(share.amountMinor, award.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
