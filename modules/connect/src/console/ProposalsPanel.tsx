// SPDX-License-Identifier: AGPL-3.0-or-later

import { LoadingState, Panel, useLoad } from '@pixel-scientists/ui';

import { loadProposalOverview } from './loaders.ts';
import { PROPOSALS_PATH } from './paths.ts';
import { LinkButton } from './proposal-parts.tsx';
import { counted } from './words.ts';

/** How many proposed changes wait for the reader, with the way to them. */
export function ProposalsPanel() {
  const { state } = useLoad(loadProposalOverview);
  const waiting = state.status === 'ready' ? state.value.waiting : 0;
  return (
    <Panel
      title="Changes agents have proposed"
      actions={
        <LinkButton to={PROPOSALS_PATH} variant={waiting > 0 ? 'primary' : 'secondary'}>
          {waiting > 0 ? 'Decide on them' : 'See them all'}
        </LinkButton>
      }
    >
      {state.status === 'loading' ? (
        <LoadingState label="Loading proposed changes" />
      ) : (
        <p className="text-body text-ink">
          {waiting > 0
            ? `${counted(waiting, 'change is', 'changes are')} waiting for a decision. Nothing changes until someone says yes.`
            : 'Nothing is waiting for you. An agent can ask for a change to a record, and it waits here until someone decides.'}
        </p>
      )}
    </Panel>
  );
}
