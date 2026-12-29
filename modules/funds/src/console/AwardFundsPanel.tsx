// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a grant's page in Grants, and a project's in Activities: the funds it
// is paid from, with a way to choose them. A grant shows it once the
// applicant has been told of the award, and a project once it has a budget
// or has spent something, which is when Fund Accounting first knows of it.

import { buttonClassName, Link, Panel, Tag, useCan, useLoad } from '@pixel-scientists/ui';

import { useStateLabels } from '../contracts/index.ts';
import { findAward } from './loaders.ts';
import { awardFundsPath, fundPath } from './paths.ts';
import { money, useNouns, useStateTones } from './words.ts';

export const AwardFundsPanel = ({ submissionId }: { submissionId: string }) => (
  <UseFunds useId={submissionId} />
);

export const ProjectFundsPanel = ({ projectId }: { projectId: string }) => (
  <UseFunds useId={projectId} />
);

function UseFunds({ useId }: { useId: string }) {
  const { state } = useLoad(findAward, useId);
  const canChange = useCan('funds.uses.manage');
  if (state.status !== 'ready' || state.value === null) return null;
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
          <p className="text-body text-muted">
            No fund has been chosen for this {useNouns[award.use].noun} yet.
          </p>
        ) : (
          <ul className="flex max-w-full min-w-0 flex-col gap-1 text-body wrap-anywhere text-ink">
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
