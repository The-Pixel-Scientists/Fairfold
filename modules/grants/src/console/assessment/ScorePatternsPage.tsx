// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  Button,
  buttonClassName,
  Disclosure,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Stats,
  Tabs,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { ConfirmDialog } from '@pixel-scientists/ui/form-builder';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { ReactNode } from 'react';

import type { ScorePatterns, StagePatterns } from '../../contracts/index.ts';
import { PROGRAMMES_PATH, programmePath, roundPath } from '../programme/paths.ts';
import { SUBMISSIONS_PATH } from '../submissions/paths.ts';
import { chooseAdjusted, loadPatterns, loadPatternsPage } from './loaders.ts';
import { AssignPage, useParam } from './Page.tsx';
import { spreadPath } from './paths.ts';
import { apartIn, placedIn } from './patterns.ts';
import { CriterionMap, PlacesTable, ReviewerMap, ReviewersTable } from './PatternTables.tsx';
import { problemLines } from './problems.ts';
import { countOf, formatInLine } from './words.ts';

function Section({
  id,
  title,
  about,
  children,
}: {
  id: string;
  title: string;
  about: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex max-w-prose flex-col gap-1">
        <h2 id={id} className="text-lg font-semibold tracking-tight text-ink">
          {title}
        </h2>
        <p className="text-body text-muted">{about}</p>
      </div>
      {children}
    </section>
  );
}

const needsWords = ({ needs }: StagePatterns) =>
  `at least ${String(needs.reviewers)} reviewers who have each scored ${String(needs.shared)} applications that somebody else scored too`;

/** How the adjustment is worked out, in words anybody can check it by. */
function Method({ stage }: { stage: StagePatterns }) {
  return (
    <Disclosure label="How the adjustment is worked out">
      <div className="flex max-w-prose flex-col gap-3 pt-2 text-body text-ink">
        <ol className="flex list-decimal flex-col gap-2 pl-5">
          <li>
            Each reviewer&apos;s totals are compared with the other reviewers&apos; totals for the
            same applications. Someone who was given the strongest applications is not counted as
            generous for it.
          </li>
          <li>
            A reviewer who marks lower than the others has points added to each of their totals. One
            who marks higher has points taken off. It is the same number of points on every total
            they gave, so their own order of applications never changes.
          </li>
          <li>
            The fewer applications a reviewer shares with the others, the smaller their adjustment,
            because a few scores can differ by chance.
          </li>
          <li>It takes {needsWords(stage)}. Below that, nothing is adjusted.</li>
        </ol>
        <p className="text-sm text-muted">
          For statisticians: a linear mixed model of the weighted totals, with applications as fixed
          effects and reviewers as random intercepts, fitted by restricted maximum likelihood. The
          adjustment is the reviewer&apos;s predicted intercept, rounded to two decimal places.
        </p>
      </div>
    </Disclosure>
  );
}

/** What stops the adjustment meaning much here, if anything. */
function Limits({ stage }: { stage: StagePatterns }) {
  if (stage.tooMany) {
    return (
      <Notice tone="warning" title="There are too many reviewers to adjust">
        Adjustments are worked out for panels of up to {stage.needs.most}. Every score here counts
        as it was given.
      </Notice>
    );
  }
  if (!stage.enough) {
    return (
      <Notice tone="warning" title="There are too few scores to adjust">
        An adjustment needs {needsWords(stage)}. Until then every score counts as it was given.
      </Notice>
    );
  }
  return (
    <>
      {!stage.sameForAll && stage.reviewers.every(({ adjustment }) => !adjustment) && (
        <Notice title="The reviewers mark alike, so nothing is adjusted">
          The differences between them are no bigger than chance would give.
        </Notice>
      )}
      {stage.sameForAll && (
        <Notice title="The same reviewers scored every application">
          Each application is already marked by the same people, so adjusting moves every mean by
          the same amount and nothing changes place.
        </Notice>
      )}
      {stage.groups > 1 && (
        <Notice
          tone="warning"
          title={`Reviewers fall into ${String(stage.groups)} groups that share no applications`}
        >
          Reviewers can only be compared inside their own group. Nothing here can say whether one
          whole group marks harder than another. To join the groups, ask someone to score an
          application from each.
        </Notice>
      )}
    </>
  );
}

function Choice({ stage, onChanged }: { stage: StagePatterns; onChanged: () => Promise<void> }) {
  const manage = useCan('grants.programmes.manage');
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [done, setDone] = useState('');
  const [refused, setRefused] = useState('');
  const on = stage.adjusting;
  const started = stage.applications.some(({ submitted }) => submitted > 0);

  async function choose() {
    setPending(true);
    setProblems([]);
    setDone('');
    setRefused('');
    try {
      await chooseAdjusted(
        stage.stage.id,
        !on,
        stage.updatedAt === undefined ? {} : { openedAt: stage.updatedAt },
      );
    } catch (error) {
      if (hasChanged(error)) {
        // What the question asked may no longer be so, so it is closed and the page read again.
        setAsking(false);
        setRefused(problemLines(error).join(' '));
        await onChanged().catch(() => undefined);
        return;
      }
      setProblems(problemLines(error));
      return;
    } finally {
      setPending(false);
    }
    setAsking(false);
    const words = on
      ? `The decisions page now uses scores as given for ${stage.stage.name}.`
      : `The decisions page now uses adjusted scores for ${stage.stage.name}.`;
    try {
      await onChanged();
      setDone(words);
    } catch (error) {
      setDone(`${words} This page could not be refreshed: ${problemLines(error).join(' ')}`);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div role="status" className="empty:hidden">
        {done !== '' && <Notice tone="success" title={done} />}
      </div>
      {refused !== '' && (
        <p role="alert" className="text-body text-danger">
          {refused}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md border border-divider p-4">
        <div className="flex max-w-prose flex-col gap-1">
          <p className="text-body font-semibold text-ink">
            {on
              ? 'The decisions page uses adjusted scores'
              : 'The decisions page uses scores as given'}
          </p>
          <p className="text-sm text-muted">
            {on
              ? 'Applications are listed by their adjusted mean, with the mean as given beside it.'
              : 'The adjusted figures on this page are only for you to look at.'}
            {!manage && ' Someone who manages programmes can change this.'}
          </p>
        </div>
        {manage && (
          <Button
            onClick={() => {
              setAsking(true);
            }}
          >
            {on ? 'Use scores as given' : 'Use adjusted scores'}
            <span className="sr-only"> for {stage.stage.name}</span>
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={asking}
        title={
          on
            ? `Use scores as given for ${stage.stage.name}?`
            : `Use adjusted scores for ${stage.stage.name}?`
        }
        description={
          <>
            {on
              ? 'The decisions page goes back to listing applications by their mean as given.'
              : 'The decisions page will list applications by their adjusted mean, with the mean as given beside it.'}{' '}
            No score changes, and people still make every decision. Your name and the time go in the
            round&apos;s history.
            {started &&
              ' Reviews are already in. It is fairest to choose before anyone has seen the scores.'}
          </>
        }
        confirm={on ? 'Use scores as given' : 'Use adjusted scores'}
        cancel="Leave it as it is"
        pending={pending}
        problems={problems}
        onConfirm={() => {
          void choose();
        }}
        onClose={() => {
          setAsking(false);
          setProblems([]);
        }}
      />
    </div>
  );
}

function StageView({ stage, onChanged }: { stage: StagePatterns; onChanged: () => Promise<void> }) {
  const assigned = stage.applications.reduce((sum, row) => sum + row.assigned, 0);
  const submitted = stage.applications.reduce((sum, row) => sum + row.submitted, 0);
  const waiting = stage.applications.filter((row) => row.submitted === 0).length;
  const hidden = stage.applications.filter((row) => row.withheld && row.submitted > 0);
  const toReview = hidden.filter((row) => row.withheld === 'own_review').length;
  const none = stage.tooMany ? 'Too many reviewers' : 'Too few scores';
  const placed = placedIn(stage);
  const moved = placed.filter((row) => row.place !== row.adjustedPlace).length;
  const largest = Math.max(
    0,
    ...stage.reviewers.map(({ adjustment }) => Math.abs(adjustment ?? 0)),
  );
  const apart = apartIn(stage);

  if (submitted === 0) {
    return (
      <div className="flex flex-col gap-6">
        <EmptyState title="No reviews are submitted yet">
          <p>
            Patterns appear here as reviewers submit. You can already choose whether this stage uses
            adjusted scores, and before the scores come in is the fairest time to do it.
          </p>
        </EmptyState>
        <Choice stage={stage} onChanged={onChanged} />
        <Method stage={stage} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4">
        <Stats
          label={`Scores at ${stage.stage.name}`}
          items={[
            {
              label: 'Reviews submitted',
              value: `${formatNumber(submitted)} of ${formatNumber(assigned)}`,
              ...(waiting === 0
                ? {}
                : { detail: `${countOf(waiting, 'application')} with none, not shown below` }),
            },
            {
              label: 'Criteria to talk through',
              value: apart,
              detail: 'Reviewers over half the scale apart',
            },
            {
              label: 'Largest adjustment',
              value: stage.enough ? formatInLine(largest) : none,
              ...(stage.enough ? { detail: 'Points on one reviewer’s totals' } : {}),
            },
            {
              label: 'Would change place',
              value: stage.enough
                ? `${formatNumber(moved)} of ${formatNumber(placed.length)}`
                : none,
              ...(stage.enough ? { detail: 'Applications, once adjusted' } : {}),
            },
          ]}
        />
        {hidden.length > 0 && (
          <Notice
            icon="lock"
            tone="info"
            title={`Scores for ${countOf(hidden.length, 'application')} are hidden from you`}
          >
            {toReview > 0 &&
              `You are still reviewing ${toReview === hidden.length ? (toReview === 1 ? 'it' : 'them') : String(toReview)}, and see what others gave once your own scores are in. `}
            {toReview < hidden.length &&
              `You declared a conflict on ${toReview === 0 ? (hidden.length === 1 ? 'it' : 'them') : String(hidden.length - toReview)}, so those scores stay hidden. `}
            Every figure here is worked out without them, so a colleague may see slightly different
            ones.
          </Notice>
        )}
      </div>
      <Section
        id={`criteria-${stage.stage.id}`}
        title="Where applications are strong and weak"
        about="Each figure is the mean of the reviewers’ scores on that criterion, with the lowest and highest under it where they differ. Highest mean total first."
      >
        <CriterionMap stage={stage} />
      </Section>
      <Section
        id={`reviewers-${stage.stage.id}`}
        title="Where reviewers disagree"
        about="Each figure is one reviewer’s weighted total. Read across a row to see how far apart the reviewers of one application are, and down a column to see whether one person marks high or low throughout."
      >
        <ReviewerMap stage={stage} />
      </Section>
      <Section
        id={`marking-${stage.stage.id}`}
        title="Who marks high or low"
        about="Beside the others who scored the same applications. Marking lower is not marking worse: use this to start a conversation, not to rate people."
      >
        <ReviewersTable stage={stage} />
      </Section>
      <Section
        id={`adjusted-${stage.stage.id}`}
        title="Scores adjusted for how each reviewer marks"
        about="An estimate of what each mean would be if every reviewer marked as high as the rest. The scores reviewers gave are never changed."
      >
        <ul className="flex max-w-prose list-disc flex-col gap-1 pl-5 text-body text-ink">
          <li>
            It cannot tell who is right. A reviewer who spotted something the others missed looks
            the same as one who marks strictly, so read the reviews before you decide.
          </li>
          <li>
            The fewer applications reviewers share, the less it has to go on. One more reviewer can
            move applications they never read.
          </li>
        </ul>
        <Limits stage={stage} />
        <Choice stage={stage} onChanged={onChanged} />
        {stage.enough && <PlacesTable stage={stage} />}
        <Method stage={stage} />
      </Section>
    </div>
  );
}

function Stages({ roundId, initial }: { roundId: string; initial: ScorePatterns }) {
  const [{ stages }, setPatterns] = useState(initial);
  const changed = async () => {
    setPatterns(await loadPatterns(roundId));
  };

  const [only] = stages;
  if (only === undefined) {
    return (
      <EmptyState
        title="No reviewers are assigned yet"
        action={
          <Link to={`${SUBMISSIONS_PATH}?roundId=${roundId}`} className={buttonClassName()}>
            Go to submissions
          </Link>
        }
      >
        <p>Patterns appear here once reviewers have scored some of the submissions.</p>
      </EmptyState>
    );
  }
  return stages.length === 1 ? (
    <StageView stage={only} onChanged={changed} />
  ) : (
    <Tabs
      label="Stages with reviewers"
      tabs={stages.map((stage) => ({
        id: stage.stage.id,
        label: stage.stage.name,
        content: <StageView stage={stage} onChanged={changed} />,
      }))}
    />
  );
}

function Patterns({ roundId }: { roundId: string }) {
  const { state, retry } = useLoad(loadPatternsPage, roundId);
  const names = state.status === 'ready' ? state.value.names : null;
  return (
    <>
      <PageHeader
        breadcrumbs={
          names
            ? [
                { label: 'Programmes', to: PROGRAMMES_PATH },
                { label: names.programme.title, to: programmePath(names.programme.id) },
                { label: names.round.title, to: roundPath(roundId) },
                { label: 'Score patterns' },
              ]
            : undefined
        }
        title="Score patterns"
        description={`How the scores${names ? ` in ${names.round.title}` : ''} compare: criterion by criterion, reviewer by reviewer, and allowing for people who mark high or low. Only staff see this.`}
        actions={
          <Link to={spreadPath(roundId)} className={buttonClassName()}>
            Score spread
          </Link>
        }
      />
      <WhenLoaded state={state} label="Loading scores" retry={retry}>
        {({ patterns }) => <Stages key={roundId} roundId={roundId} initial={patterns} />}
      </WhenLoaded>
    </>
  );
}

/** How a round's scores compare, for staff who assign reviews: two heat maps, how each reviewer marks, and the choice to allow for it. */
export default function ScorePatternsPage() {
  return (
    <AssignPage title="Score patterns">
      <Patterns roundId={useParam('roundId')} />
    </AssignPage>
  );
}
