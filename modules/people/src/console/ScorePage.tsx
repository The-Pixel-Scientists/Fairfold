// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One candidate for the reader to score: what they sent, as the panel may
// see it, beside each criterion. The others' scores show once these are sent.

import { apiBasePath, call } from '@pixel-scientists/domain/api';
import {
  Button,
  ErrorSummary,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  SaidNotice,
  Tag,
  useLeaveGuard,
  useLoad,
  useRecordTitle,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  AreaField,
  LinkButton,
  naming,
  oneOf,
  Section,
  useFilters,
  useOpened,
  useParam,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { downloadScoringFile, formatInstantDay, saveScoring, steps } from '../contracts/index.ts';
import type { ScoringPage, SheetInput } from '../contracts/index.ts';
import { loadScoring } from './loaders.ts';
import { Gate } from './Page.tsx';
import { Files, Sent, SheetHeading, SheetView } from './parts.tsx';
import { scorePath, SCORING_PATH } from './paths.ts';
import { weightWords } from './SelectionForm.tsx';
import { candidateName, stepWords } from './words.ts';

const known = { step: oneOf(steps) };

interface Draft {
  scores: Readonly<Record<string, { score: string; note: string }>>;
  comment: string;
}

const draftOf = ({ criteria, mine }: ScoringPage): Draft => ({
  scores: Object.fromEntries(
    criteria.map(({ id }) => {
      const line = mine.scores.find(({ criterionId }) => criterionId === id);
      return [id, { score: String(line?.score ?? ''), note: line?.note ?? '' }];
    }),
  ),
  comment: mine.comment,
});

const inputOf = ({ scores, comment }: Draft, sending: boolean): SheetInput => ({
  scores: Object.entries(scores).flatMap(([criterionId, { score, note }]) =>
    score === '' && note.trim() === ''
      ? []
      : [{ criterionId, score: score === '' ? null : Number(score), note }],
  ),
  comment,
  send: sending,
});

function ScoreForm({
  page,
  onSaved,
}: {
  page: ScoringPage;
  onSaved: (page: ScoringPage, sent: boolean) => void;
}) {
  const [initial, setInitial] = useState(() => draftOf(page));
  const [draft, setDraft] = useState(initial);
  const [sending, setSending] = useState(true);
  const [done, setDone] = useState(false);
  useLeaveGuard(!done && draft !== initial);
  const opened = useOpened(page);
  // The API names a score by its place in the request; the page, by its criterion.
  const places = inputOf(draft, true).scores.map(({ criterionId }) => criterionId);
  const form = useSubmit(
    [...page.criteria.flatMap(({ id }) => [`score-${id}`, `note-${id}`]), 'scores', 'comment'],
    naming(
      (field) => {
        const [, place, part] = /^body\.scores\.(\d+)(?:\.(\w+))?/.exec(field) ?? [];
        const id = place === undefined ? undefined : places[Number(place)];
        if (id !== undefined) return `${part === 'note' ? 'note' : 'score'}-${id}`;
        return field.replace(/^body\./, '');
      },
      async () => {
        const saved = await opened((options) =>
          call(
            saveScoring,
            {
              params: { candidateId: page.id },
              query: { step: page.step },
              body: inputOf(draft, sending),
            },
            options,
          ),
        );
        setInitial(draft);
        if (sending) setDone(true);
        onSaved(saved, sending);
      },
    ),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <div id="scores" tabIndex={-1} className="flex flex-col gap-8">
        {page.criteria.map((criterion) => {
          const value = draft.scores[criterion.id] ?? { score: '', note: '' };
          const change = (next: Partial<typeof value>) => {
            setDraft({
              ...draft,
              scores: { ...draft.scores, [criterion.id]: { ...value, ...next } },
            });
          };
          const error = form.errorFor(`score-${criterion.id}`);
          return (
            <div key={criterion.id} className="flex flex-col gap-4">
              <RadioGroup
                id={`score-${criterion.id}`}
                name={`score-${criterion.id}`}
                legend={criterion.name}
                hint={
                  <>
                    {`${criterion.essential ? 'Essential' : 'Desirable'}. ${weightWords(criterion.weight)}.`}
                    {criterion.guidance !== '' && (
                      <span className="mt-1 block whitespace-pre-line">{criterion.guidance}</span>
                    )}
                  </>
                }
                value={value.score}
                onValueChange={(score) => {
                  change({ score });
                }}
                options={page.scoreWords.map((words, score) => ({
                  value: String(score),
                  label: `${String(score)}: ${words}`,
                }))}
                {...(error === undefined ? {} : { error })}
              />
              <AreaField
                form={form}
                id={`note-${criterion.id}`}
                label={`Why, for “${criterion.name}” (optional)`}
                rows={2}
                value={value.note}
                onChange={(note) => {
                  change({ note });
                }}
              />
            </div>
          );
        })}
      </div>
      <AreaField
        form={form}
        id="comment"
        label="Anything else (optional)"
        hint="The candidate can ask for a copy of what you write."
        rows={4}
        value={draft.comment}
        onChange={(comment) => {
          setDraft({ ...draft, comment });
        }}
      />
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          variant="primary"
          aria-disabled={form.pending || undefined}
          onClick={() => {
            setSending(true);
          }}
        >
          Send scores
        </Button>
        <Button
          type="submit"
          aria-disabled={form.pending || undefined}
          onClick={() => {
            setSending(false);
          }}
        >
          Save for later
        </Button>
      </div>
      <p className="text-sm text-muted">
        Once you send them they are fixed, and you see what the others gave.
      </p>
    </form>
  );
}

function Given({ page }: { page: ScoringPage }) {
  const timeZone = useTenantTimeZone();
  const top = page.scoreWords.length - 1;
  const { mine } = page;
  return (
    <div className="flex flex-col gap-stack">
      {mine.sentAt === null ? (
        <p className="text-body text-muted">
          {page.open
            ? 'You have not sent scores yet.'
            : 'You sent no scores, and it is too late to send them now.'}
        </p>
      ) : (
        <Section title="Your scores">
          <p className="text-sm text-muted">{`Sent ${formatInstantDay(mine.sentAt, timeZone)}`}</p>
          <SheetView
            sheet={{
              id: 'mine',
              step: page.step,
              scorer: null,
              sentAt: mine.sentAt,
              scores: mine.scores,
              average: null,
              comment: mine.comment,
            }}
            criteria={page.criteria}
            scoreWords={page.scoreWords}
          />
        </Section>
      )}
      {mine.sentAt !== null && (
        <Section title="What the others gave">
          {page.others.length === 0 ? (
            <p className="text-body text-muted">Nobody else has sent scores yet.</p>
          ) : (
            <ul className="flex flex-col gap-5">
              {page.others.map((sheet) => (
                <li key={sheet.id} className="flex flex-col gap-3">
                  <SheetHeading sheet={sheet} top={top} />
                  <SheetView sheet={sheet} criteria={page.criteria} scoreWords={page.scoreWords} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
}

function ScoreView({ initial }: { initial: ScoringPage }) {
  const timeZone = useTenantTimeZone();
  const [page, setPage] = useState(initial);
  const [said, setSaid] = useState('');
  const name = candidateName(page);
  useRecordTitle(name);
  const scoring = page.open && page.mine.sentAt === null;
  return (
    <>
      <PageHeader
        title={name}
        eyebrow={<Tag tone="info">{stepWords[page.step]}</Tag>}
        description={page.vacancy.name}
        breadcrumbs={[{ label: 'Candidates to score', to: SCORING_PATH }, { label: name }]}
        actions={
          page.nextId !== null && (
            <LinkButton
              to={scorePath(page.nextId, page.step)}
              variant={scoring ? 'secondary' : 'primary'}
            >
              Next to score
            </LinkButton>
          )
        }
      />
      <SaidNotice>{said}</SaidNotice>
      {page.blind && (
        <Notice title="You are not told who this is">
          Score what they wrote. Names, contact details and files show once shortlisting is
          finished.
        </Notice>
      )}
      <div className="grid gap-stack lg:grid-cols-2 lg:items-start">
        <div className="flex min-w-0 flex-col gap-stack">
          {page.questions.length > 0 && (
            <Panel title="Ask everyone">
              <ol className="flex list-decimal flex-col gap-3 ps-5 text-body text-ink">
                {page.questions.map((question) => (
                  <li key={question.id}>
                    {question.words}
                    {question.listenFor !== '' && (
                      <span className="block whitespace-pre-line text-sm text-muted">
                        {`Listen for: ${question.listenFor}`}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </Panel>
          )}
          <Panel title="What they sent">
            <Sent message={page.message} answers={page.answers} />
          </Panel>
          {page.documents.length > 0 && (
            <Panel title="Files">
              <Files
                documents={page.documents}
                timeZone={timeZone}
                href={(fileId) =>
                  `${apiBasePath}${downloadScoringFile.path
                    .replace(':candidateId', page.id)
                    .replace(':fileId', fileId)}`
                }
              />
            </Panel>
          )}
        </div>
        <Panel title={scoring ? 'Your scores' : 'Scores'}>
          {scoring ? (
            <ScoreForm
              page={page}
              onSaved={(next, sent) => {
                setPage(next);
                setSaid(sent ? 'Your scores are sent.' : 'Saved. Nobody else sees them yet.');
                window.scrollTo({ top: 0 });
              }}
            />
          ) : (
            <Given page={page} />
          )}
        </Panel>
      </div>
    </>
  );
}

function Loaded() {
  const candidateId = useParam('candidateId');
  const [{ step = 'sift' }] = useFilters(known);
  const { state, retry } = useLoad(loadScoring, `${candidateId} ${step}`);
  return (
    <WhenLoaded state={state} label="Loading the candidate" retry={retry}>
      {(page) => <ScoreView key={`${page.id} ${page.step}`} initial={page} />}
    </WhenLoaded>
  );
}

export default function ScorePage() {
  return (
    <Gate permission="people.panel.score" title="Score a candidate">
      <Loaded />
    </Gate>
  );
}
