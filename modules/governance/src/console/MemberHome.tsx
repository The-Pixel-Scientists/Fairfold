// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Governance for someone who does not read its records, such as a reviewer:
// what is asked of them, and the parts they may open.

import { call } from '@pixel-scientists/domain/api';
import {
  AccessAdvice,
  EmptyState,
  Notice,
  PageHeader,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { getOwnInterests, getPolicyLibrary } from '../contracts/index.ts';
import { LinkButton } from './Page.tsx';
import { INCIDENTS_PATH, LIBRARY_PATH, OWN_INTERESTS_PATH } from './paths.ts';
import { plural } from './registers/parts.tsx';
import { SectionNav } from './SectionNav.tsx';
import { formatDay } from './words.ts';

const loadLibrary = () => call(getPolicyLibrary, {});
const loadOwn = () => call(getOwnInterests, {});

export function PoliciesAsked() {
  const { state, retry } = useLoad(loadLibrary);
  return (
    <WhenLoaded state={state} label="Loading your policies" retry={retry}>
      {({ policies }) => {
        const waiting = policies.filter((policy) => policy.asked && policy.readAt === null).length;
        return (
          <Notice
            tone={waiting === 0 ? 'success' : 'warning'}
            title={
              waiting === 0
                ? 'You have no policies to read'
                : `${plural(waiting, 'policy', 'policies')} for you to read`
            }
            action={<LinkButton to={LIBRARY_PATH}>Open the policies</LinkButton>}
          >
            {plural(policies.length, 'policy is', 'policies are')} in force.
          </Notice>
        );
      }}
    </WhenLoaded>
  );
}

export function InterestsAsked() {
  const { state, retry } = useLoad(loadOwn);
  return (
    <WhenLoaded state={state} label="Loading your interests" retry={retry}>
      {({ confirmedOn, dueOn, today }) => {
        const due = dueOn === null || dueOn <= today;
        return (
          <Notice
            tone={due ? 'warning' : 'success'}
            title={due ? 'Confirm your interests' : 'Your interests are up to date'}
            action={<LinkButton to={OWN_INTERESTS_PATH}>Open my interests</LinkButton>}
          >
            {confirmedOn === null
              ? 'Say what you have to declare, or that you have nothing.'
              : `You last confirmed them on ${formatDay(confirmedOn)}.`}
          </Notice>
        );
      }}
    </WhenLoaded>
  );
}

export function MemberHome() {
  const library = useCan('governance.policies.read');
  const own = useCan('governance.interests.declare');
  const incidents = useCan('governance.incidents.read');
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Governance"
        description="The policies you work to, and what you have declared."
      >
        <SectionNav />
      </PageHeader>
      {!library && !own && !incidents ? (
        <EmptyState title="You cannot see governance records">
          <AccessAdvice>
            Ask an administrator at your organisation to give you access to Governance.
          </AccessAdvice>
        </EmptyState>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {library && <PoliciesAsked />}
          {own && <InterestsAsked />}
          {incidents && (
            <Notice
              tone="info"
              title="Incidents"
              action={<LinkButton to={INCIDENTS_PATH}>Open the incidents</LinkButton>}
            >
              What went wrong, who was told and what was done.
            </Notice>
          )}
        </div>
      )}
    </div>
  );
}
