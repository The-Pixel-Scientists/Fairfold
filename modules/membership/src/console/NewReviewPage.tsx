// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Starts a review: which year, who could be picked and how many are. The
// draw is random and kept, so anyone can check nobody was singled out.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  ErrorSummary,
  PageHeader,
  Panel,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  counted,
  LinkButton,
  naming,
  TextField,
  topField,
  typedNumber,
} from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { drawDevelopmentReview } from '../contracts/index.ts';
import type { MemberChoices } from '../contracts/index.ts';
import { NotRecorded, useReadsDevelopment, yearLabel, yearsTo } from './development.tsx';
import { loadChoices, loadPool } from './loaders.ts';
import { Gate } from './Page.tsx';
import { DEVELOPMENT_PATH, MEMBERSHIP_PATH, reviewPath, REVIEWS_PATH } from './paths.ts';

const YEARS_BACK = 3;

/** How many members the choices so far would draw from. */
function Pool({ poolKey }: { poolKey: string }) {
  const { state } = useLoad(loadPool, poolKey);
  return (
    <p role="status" className="text-body text-ink">
      {state.status === 'ready'
        ? state.value.members === 0
          ? 'Nobody fits these choices. A grade needs a target in Settings to be reviewed.'
          : `${counted(state.value.members, 'member', 'members')} could be picked.`
        : state.status === 'loading'
          ? 'Counting who could be picked.'
          : 'We could not count who could be picked.'}
    </p>
  );
}

function Form({ choices, startsOn }: { choices: MemberChoices; startsOn: string }) {
  const navigate = useNavigate();
  // The year just gone is the likeliest, since it is over.
  const [initial] = useState(() => ({
    title: '',
    year: String(Number(startsOn.slice(0, 4)) - 1),
    gradeIds: [] as readonly string[],
    skipYears: '0',
    size: '',
    words: '',
    replyBy: '',
  }));
  const [draft, setDraft] = useState(initial);
  const [savedTo, setSavedTo] = useState<string | null>(null);
  useLeaveGuard(savedTo === null && draft !== initial);

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (savedTo !== null) navigate(savedTo);
  }, [savedTo, navigate]);

  const set = (key: Exclude<keyof typeof draft, 'gradeIds'>) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  const skipYears = typedNumber(draft.skipYears);
  const sample = {
    year: Number(draft.year),
    gradeIds: [...draft.gradeIds],
    skipYears,
  };
  const form = useSubmit(
    ['title', 'year', 'gradeIds', 'skipYears', 'size', 'replyBy', 'words'],
    naming(topField, async () => {
      const review = await call(drawDevelopmentReview, {
        body: {
          ...sample,
          title: draft.title,
          size: typedNumber(draft.size),
          words: draft.words,
          replyBy: draft.replyBy,
        },
      });
      setSavedTo(reviewPath(review.id));
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Who could be picked">
        <div className="flex flex-col gap-5">
          <ChoiceField
            form={form}
            id="year"
            label="The year to look at"
            none={null}
            value={draft.year}
            onChange={set('year')}
            options={yearsTo(startsOn, YEARS_BACK).map((year) => ({
              value: String(year),
              label: yearLabel(year, startsOn),
            }))}
          />
          <fieldset id="gradeIds" tabIndex={-1} className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-1 text-body font-medium text-ink">Grades (optional)</legend>
            <p className="text-sm text-muted sm:col-span-2">
              Tick none to draw from every grade with a target.
            </p>
            {choices.grades
              .filter(({ who }) => who !== 'organisation')
              .map(({ id, name }) => (
                <Checkbox
                  key={id}
                  label={name}
                  checked={draft.gradeIds.includes(id)}
                  onCheckedChange={(ticked) => {
                    setDraft({
                      ...draft,
                      gradeIds: ticked
                        ? [...draft.gradeIds, id]
                        : draft.gradeIds.filter((each) => each !== id),
                    });
                  }}
                />
              ))}
          </fieldset>
          <TextField
            form={form}
            id="skipYears"
            type="number"
            label="Leave out anyone reviewed in the last few years"
            hint="A number of years. 0 leaves nobody out."
            value={draft.skipYears}
            onChange={set('skipYears')}
          />
          {Number.isInteger(skipYears) && skipYears >= 0 && skipYears <= 10 && (
            <Pool poolKey={JSON.stringify(sample)} />
          )}
        </div>
      </Panel>
      <Panel title="The review">
        <div className="flex flex-col gap-5">
          <TextField
            form={form}
            id="title"
            label="Name"
            hint="Members read this, such as “2026 review”."
            value={draft.title}
            onChange={set('title')}
          />
          <TextField
            form={form}
            id="size"
            type="number"
            label="How many members to pick"
            hint="At random. If fewer could be picked, all of them are."
            value={draft.size}
            onChange={set('size')}
          />
          <TextField
            form={form}
            id="replyBy"
            type="date"
            label="Reply by"
            value={draft.replyBy}
            onChange={set('replyBy')}
          />
          <AreaField
            form={form}
            id="words"
            label="What you are asking them for (optional)"
            hint="They read this on the portal, beside their record of the year."
            value={draft.words}
            onChange={set('words')}
          />
        </div>
      </Panel>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Pick members and ask them
        </Button>
        <LinkButton to={REVIEWS_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) =>
        choices.developmentStarts === null ? (
          <NotRecorded />
        ) : (
          <Form choices={choices} startsOn={choices.developmentStarts} />
        )
      }
    </WhenLoaded>
  );
}

export default function NewReviewPage() {
  const reads = useReadsDevelopment();
  return (
    <Gate permission="membership.development.manage" title="Start a review">
      <PageHeader
        title="Start a review"
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Development', ...(reads && { to: DEVELOPMENT_PATH }) },
          { label: 'Reviews', to: REVIEWS_PATH },
          { label: 'Start a review' },
        ]}
      />
      <Body />
    </Gate>
  );
}
