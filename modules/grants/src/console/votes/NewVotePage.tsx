// SPDX-License-Identifier: AGPL-3.0-or-later

import { idSchema } from '@pixel-scientists/domain';
import { call, ProblemError } from '@pixel-scientists/domain/api';
import { messages } from '@pixel-scientists/domain/platform';
import {
  EmptyState,
  FormField,
  Link,
  PageHeader,
  Select,
  useLoad,
  useNavigate,
  useSearch,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { SearchSchema } from '@pixel-scientists/ui';
import { useState } from 'react';

import { createVote, voteMessages } from '../../contracts/index.ts';
import type { ProgrammeList } from '../../contracts/index.ts';
import { loadProgrammes } from '../programme/loaders.ts';
import { ManagePage } from '../programme/Page.tsx';
import { PROGRAMMES_PATH } from '../programme/paths.ts';
import { voteDraft } from './voteDraft.ts';
import { VoteForm } from './VoteForm.tsx';
import { votePath, VOTES_PATH } from './words.ts';

/** The round in the address, where the page was opened from one. */
const search: SearchSchema<string> = {
  safeParse: (input) => {
    const round = idSchema.safeParse((input as Record<string, unknown>)['round']);
    return round.success ? { success: true, data: round.data } : { success: false, error: null };
  },
};
const empty = voteDraft();
const ROUND = 'vote-round';

function StartVote({ programmes, asked }: { programmes: ProgrammeList; asked: string }) {
  const navigate = useNavigate();
  const [roundId, setRoundId] = useState(asked);
  const [missing, setMissing] = useState(false);
  const withRounds = programmes.programmes.filter(({ rounds }) => rounds.length > 0);
  const round = withRounds.flatMap(({ rounds }) => rounds).find(({ id }) => id === roundId);
  if (withRounds.length === 0) {
    return (
      <EmptyState
        title="You have no rounds yet"
        headingLevel="h2"
        action={<Link to={PROGRAMMES_PATH}>Go to Programmes</Link>}
      >
        <p>A vote is held on submissions to a round, so add a programme and a round first.</p>
      </EmptyState>
    );
  }
  return (
    <VoteForm
      label="Start a vote"
      initial={empty}
      currency={round?.budget.currency ?? 'GBP'}
      zone={
        round === undefined
          ? "In the round's time zone"
          : `In the ${round.timeZone} time zone, which is the round's`
      }
      submit="Start the vote"
      extraFields={[ROUND]}
      save={async (body) => {
        if (round === undefined) {
          setMissing(true);
          throw new ProblemError(400, messages.fixFields, {
            errors: [{ field: 'round', message: voteMessages.roundOpen }],
          });
        }
        navigate(votePath((await call(createVote, { params: { roundId: round.id }, body })).id));
      }}
    >
      <FormField
        id={ROUND}
        label="Round"
        hint="The ballot is made up of submissions to it."
        error={missing && round === undefined ? voteMessages.roundOpen : undefined}
        className="w-full max-w-md"
      >
        <Select
          value={roundId}
          onChange={(event) => {
            setRoundId(event.currentTarget.value);
          }}
        >
          <option value="">Choose a round</option>
          {withRounds.map((programme) => (
            <optgroup key={programme.id} label={programme.title}>
              {programme.rounds.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </FormField>
    </VoteForm>
  );
}

function NewVote() {
  const query = useSearch(search);
  const { state, retry } = useLoad(loadProgrammes);
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Community votes', to: VOTES_PATH }, { label: 'New vote' }]}
        title="New vote"
        description="Say how the vote works. You then put submissions on the ballot and say who may vote, and nothing is public until you set it."
      />
      <WhenLoaded state={state} label="Loading your rounds" retry={retry}>
        {(programmes) => (
          <StartVote programmes={programmes} asked={query.success ? query.data : ''} />
        )}
      </WhenLoaded>
    </>
  );
}

/** Starts a community vote, for those who set up programmes. */
export default function NewVotePage() {
  return (
    <ManagePage title="New vote">
      <NewVote />
    </ManagePage>
  );
}
