// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  DateInput,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  Meter,
  Notice,
  PageHeader,
  Panel,
  Select,
  Textarea,
  useLeaveGuard,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { hasChanged, useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  defaultReviewKinds,
  listReviewKindNames,
  MAX_CRITERIA,
  MAX_QUESTIONS,
  nameReviewKind,
  reviewKindLabel,
  setRubric,
} from '../../contracts/index.ts';
import type { ReviewKindName, Stage, UsedRubric } from '../../contracts/index.ts';
import { useReviewKindLabel } from '../wording.ts';
import { ConfirmDialog } from '../forms/ConfirmDialog.tsx';
import { CopyRubricDialog } from './CopyRubricDialog.tsx';
import { FormFooter } from './FormFooter.tsx';
import { loadRound } from './loaders.ts';
import { LinkButton, ManagePage, useParam } from './Page.tsx';
import { PROGRAMMES_PATH, programmePath, roundPath } from './paths.ts';
import { naming } from './problems.ts';
import {
  BOXES,
  boxFor,
  boxId,
  contentOf,
  copiesOf,
  itemsOf,
  kindNameOf,
  kindOf,
  numberOf,
  QUESTION_BOXES,
  questionBoxId,
  questionContentOf,
  questionCopiesOf,
  questionItemsOf,
  REVIEW_BOXES,
  rewordedIn,
  rubricBody,
} from './rubricDraft.ts';
import { ScoreWords } from './ScoreWords.tsx';
import type { Item, QuestionItem, ReviewSettings } from './rubricDraft.ts';

/** The choice that opens the box for a kind of the funder's own. No key has a space, so it is never a kind. */
const OWN_KIND = 'own kind';

/** A weight as a percentage of the total, for the bars. */
const shareOf = (weight: number, total: number) =>
  total > 0 ? `${String(Math.round((weight / total) * 100))}%` : '0%';

const isDefault = (kind: string) => defaultReviewKinds.includes(kind);

function RubricEditor({
  roundId,
  stage,
  ownKinds,
}: {
  roundId: string;
  stage: Stage;
  /** The funder's own kinds of review, by key, with their names and when each was last named. */
  ownKinds: ReadonlyMap<string, ReviewKindName>;
}) {
  const [saved, setSaved] = useState(() => itemsOf(stage.criteria));
  const [items, setItems] = useState(saved);
  const [savedQuestions, setSavedQuestions] = useState(() => questionItemsOf(stage.questions));
  const [questions, setQuestions] = useState(savedQuestions);
  const [names, setNames] = useState(
    () => new Map([...ownKinds].map(([key, { name }]) => [key, name])),
  );
  const [namedAt, setNamedAt] = useState(
    () => new Map([...ownKinds].map(([key, { updatedAt }]) => [key, updatedAt])),
  );
  const kindLabel = useReviewKindLabel();
  const settingsOf = ({ reviewKind, reviewKindName, reviewsDueOn }: Stage): ReviewSettings => ({
    reviewKind,
    ownKindName: null,
    kindName: isDefault(reviewKind) ? null : (reviewKindName ?? reviewKindLabel(reviewKind)),
    reviewsDueOn,
  });
  const [savedReview, setSavedReview] = useState(() => settingsOf(stage));
  const [review, setReview] = useState(savedReview);
  const [done, setDone] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [copying, setCopying] = useState(false);
  const scored = stage.scoredReviews ?? 0;
  const locked = scored > 0;
  const opened = useOpened({ updatedAt: stage.updatedAt ?? null });
  const nextKey = useRef(0);
  const focusAfter = useRef<string | null>(null);

  useLeaveGuard(
    contentOf(items) !== contentOf(saved) ||
      questionContentOf(questions) !== questionContentOf(savedQuestions) ||
      kindOf(review) !== savedReview.reviewKind ||
      kindNameOf(review) !== savedReview.kindName ||
      review.reviewsDueOn !== savedReview.reviewsDueOn,
  );

  useEffect(() => {
    if (focusAfter.current === null) return;
    document.getElementById(focusAfter.current)?.focus();
    focusAfter.current = null;
  }, [items, questions]);

  const form = useSubmit(
    [
      ...REVIEW_BOXES,
      ...items.flatMap((_, index) => BOXES.map((box) => boxId(index, box))),
      'add-criterion',
      ...questions.flatMap((_, index) => QUESTION_BOXES.map((box) => questionBoxId(index, box))),
      'add-question',
    ],
    naming(boxFor, async () => {
      const body = rubricBody(items, review, questions);
      const name = kindNameOf(review);
      // The name first, so the rubric's answer carries it.
      if (!isDefault(body.reviewKind) && name !== null && name !== names.get(body.reviewKind)) {
        const key = body.reviewKind;
        const named = await call(
          nameReviewKind,
          { body: { key, name } },
          { openedAt: namedAt.get(key) },
        ).catch((error: unknown) => {
          // They have been told, so the next save is theirs to make.
          if (hasChanged(error)) setNamedAt((now) => new Map([...now, [key, undefined]]));
          throw error;
        });
        setNamedAt((now) => new Map([...now, [named.key, named.updatedAt]]));
        setNames((current) => new Map([...current, [named.key, named.name]]));
      }
      const result = await opened((options) =>
        call(setRubric, { params: { stageId: stage.id }, body }, options),
      );
      setSaved(itemsOf(result.criteria));
      setItems(itemsOf(result.criteria));
      setSavedQuestions(questionItemsOf(result.questions));
      setQuestions(questionItemsOf(result.questions));
      setSavedReview(settingsOf(result));
      setReview(settingsOf(result));
      setDone(true);
    }),
  );

  // Once there are scores, new words go under them as they stand (#965), so it is asked first.
  const reworded = locked ? rewordedIn(saved, items) : [];
  const [asking, setAsking] = useState(false);
  const page = useRef<HTMLFormElement>(null);
  const agreed = useRef(false);

  const total = items.reduce((sum, { weight }) => sum + numberOf(weight), 0);
  const nameOf = (item: Item, index: number) =>
    item.label.trim() || `criterion ${String(index + 1)}`;

  function change(next: Item[], say: string, focus: string) {
    setItems(next);
    setDone(false);
    setAnnouncement(say);
    focusAfter.current = focus;
  }

  function edit(key: string, patch: Partial<Item>) {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
    setDone(false);
  }

  function move(index: number, by: -1 | 1) {
    const item = items[index];
    const target = index + by;
    if (item === undefined || target < 0 || target >= items.length) return;
    const next = items.filter((_, position) => position !== index);
    next.splice(target, 0, item);
    change(
      next,
      `${nameOf(item, index)} moved to position ${String(target + 1)} of ${String(items.length)}`,
      boxId(target, by === -1 ? 'up' : 'down'),
    );
  }

  function remove(index: number) {
    const item = items[index];
    if (item === undefined) return;
    change(
      items.filter((_, position) => position !== index),
      `${nameOf(item, index)} removed`,
      items.length > 1 ? boxId(Math.min(index, items.length - 2), 'label') : 'add-criterion',
    );
  }

  function add() {
    if (items.length >= MAX_CRITERIA) return;
    nextKey.current += 1;
    change(
      [
        ...items,
        {
          key: `new-${String(nextKey.current)}`,
          label: '',
          guidance: '',
          weight: '',
          scaleMin: '1',
          scaleMax: '5',
          words: {},
        },
      ],
      'Criterion added',
      boxId(items.length, 'label'),
    );
  }

  /** Another rubric in place of this one. Nothing is saved, so leaving the page undoes it. */
  function use({ stage: from, criteria, questions: asked }: UsedRubric) {
    nextKey.current += 1;
    const key = `copy-${String(nextKey.current)}`;
    setCopying(false);
    setQuestions(questionCopiesOf(asked, key));
    change(
      copiesOf(criteria, key),
      `${String(criteria.length)} criteria copied from ${from.name}. They are not saved yet.`,
      boxId(0, 'label'),
    );
  }

  const questionName = (item: QuestionItem, index: number) =>
    item.label.trim() || `question ${String(index + 1)}`;

  function changeQuestions(next: QuestionItem[], say: string, focus: string) {
    setQuestions(next);
    setDone(false);
    setAnnouncement(say);
    focusAfter.current = focus;
  }

  function editQuestion(key: string, patch: Partial<QuestionItem>) {
    setQuestions((current) =>
      current.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
    setDone(false);
  }

  function moveQuestion(index: number, by: -1 | 1) {
    const item = questions[index];
    const target = index + by;
    if (item === undefined || target < 0 || target >= questions.length) return;
    const next = questions.filter((_, position) => position !== index);
    next.splice(target, 0, item);
    changeQuestions(
      next,
      `${questionName(item, index)} moved to position ${String(target + 1)} of ${String(questions.length)}`,
      questionBoxId(target, by === -1 ? 'up' : 'down'),
    );
  }

  function removeQuestion(index: number) {
    const item = questions[index];
    if (item === undefined) return;
    changeQuestions(
      questions.filter((_, position) => position !== index),
      `${questionName(item, index)} removed`,
      questions.length > 1
        ? questionBoxId(Math.min(index, questions.length - 2), 'label')
        : 'add-question',
    );
  }

  function addQuestion() {
    if (questions.length >= MAX_QUESTIONS) return;
    nextKey.current += 1;
    changeQuestions(
      [
        ...questions,
        {
          key: `new-question-${String(nextKey.current)}`,
          label: '',
          guidance: '',
          required: false,
        },
      ],
      'Question added',
      questionBoxId(questions.length, 'label'),
    );
  }

  const listedKinds = [
    ...defaultReviewKinds,
    ...[...names.keys()].sort((a, b) =>
      (names.get(a) ?? a).localeCompare(names.get(b) ?? b, LANGUAGE),
    ),
    ...(isDefault(savedReview.reviewKind) || names.has(savedReview.reviewKind)
      ? []
      : [savedReview.reviewKind]),
  ];

  return (
    <form
      ref={page}
      noValidate
      onSubmit={(event) => {
        if (reworded.length > 0 && !agreed.current) {
          event.preventDefault();
          setAsking(true);
          return;
        }
        agreed.current = false;
        form.onSubmit(event);
      }}
      className="flex flex-col gap-stack"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Kind of review">
        <p className="-mt-2 text-sm text-muted">
          An application can have a different kind of review at each stage it moves through, each
          with its own criteria, reviewers and due date.
        </p>
        <FormField
          id="reviewKind"
          label="What reviewers do at this stage"
          error={form.errorFor('reviewKind')}
          className="max-w-sm"
        >
          <Select
            value={review.ownKindName === null ? review.reviewKind : OWN_KIND}
            onChange={(event) => {
              const chosen = event.currentTarget.value;
              setReview((current) =>
                chosen === OWN_KIND
                  ? { ...current, ownKindName: '' }
                  : {
                      ...current,
                      reviewKind: chosen,
                      ownKindName: null,
                      kindName: isDefault(chosen)
                        ? null
                        : (names.get(chosen) ?? reviewKindLabel(chosen)),
                    },
              );
              setDone(false);
            }}
          >
            {listedKinds.map((kind) => (
              <option key={kind} value={kind}>
                {kindLabel(kind, names.get(kind))}
              </option>
            ))}
            <option value={OWN_KIND}>Another kind of review</option>
          </Select>
        </FormField>
        {review.ownKindName !== null && (
          <FormField
            id="reviewKindName"
            label="Name of this kind of review"
            hint="Your own words, such as Site visit or Safeguarding check. Reviewers see this name beside each review."
            error={form.errorFor('reviewKindName')}
            className="max-w-sm"
          >
            <Input
              value={review.ownKindName}
              autoComplete="off"
              maxLength={60}
              onChange={(event) => {
                const ownKindName = event.currentTarget.value;
                setReview((current) => ({ ...current, ownKindName }));
                setDone(false);
              }}
            />
          </FormField>
        )}
        {review.ownKindName === null && review.kindName !== null && (
          <FormField
            id="reviewKindName"
            label="Name of this kind of review"
            hint="Change it here to rename it everywhere it is used, in every round. The kinds every funder starts with are renamed in the Wording settings."
            error={form.errorFor('reviewKindName')}
            className="max-w-sm"
          >
            <Input
              value={review.kindName}
              autoComplete="off"
              maxLength={60}
              onChange={(event) => {
                const kindName = event.currentTarget.value;
                setReview((current) => ({ ...current, kindName }));
                setDone(false);
              }}
            />
          </FormField>
        )}
        <DateInput
          legend="Reviews due by (optional)"
          id="reviewsDueOn"
          hint="Reviewers see this date beside each review. Leave it empty if there is no deadline."
          value={review.reviewsDueOn ?? ''}
          error={form.errorFor('reviewsDueOn')}
          onChange={(answer) => {
            setReview((current) => ({ ...current, reviewsDueOn: answer || null }));
            setDone(false);
          }}
        />
      </Panel>
      {locked && (
        <Notice
          title={
            scored === 1
              ? 'One review has scores saved, so the scoring is fixed'
              : `${String(scored)} reviews have scores saved, so the scoring is fixed`
          }
        >
          The criteria, their weights, their scales and what each score means stay as they are, so
          that no score already given changes. That includes scores in a review still under way. You
          can still correct a criterion&apos;s name or guidance, and the order. Keep its meaning:
          the scores already given stay under the new words. To score on something different, add
          another stage to the round.
        </Notice>
      )}
      {items.length > 0 && (
        <Panel
          title="Weights"
          actions={
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-sm font-medium text-muted">Total weight</span>
              <span className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
                {total}
              </span>
            </p>
          }
        >
          <p className="-mt-2 text-sm text-muted">
            Weights are whole numbers from 1 to 100. A criterion with a weight of 4 counts twice as
            much as one with a weight of 2.
          </p>
          <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item, index) => (
              <Meter
                key={item.key}
                label={item.label.trim() || `Criterion ${String(index + 1)}`}
                value={numberOf(item.weight)}
                max={Math.max(total, 1)}
                valueText={shareOf(numberOf(item.weight), total)}
              />
            ))}
          </div>
        </Panel>
      )}
      <section aria-labelledby="criteria-heading" className="flex flex-col gap-2">
        <h2 id="criteria-heading" className="text-lg font-semibold tracking-tight text-ink">
          Criteria
        </h2>
        <p className="text-body text-muted">
          Reviewers see the criteria in this order. A score runs from the lowest score to the
          highest, between 0 and 10.
        </p>
        {!locked && (
          <div>
            <Button
              id="copy-rubric"
              onClick={() => {
                setCopying(true);
              }}
            >
              Start from another rubric
            </Button>
          </div>
        )}
        <p role="status" className="sr-only">
          {announcement}
        </p>
        {items.length === 0 ? (
          <EmptyState title="No rubric for this stage" headingLevel="h3">
            <p>
              Add a criterion to make this a stage where reviewers score. Leave it empty if nobody
              scores here.
            </p>
          </EmptyState>
        ) : (
          <ol role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
            {items.map((item, index) => (
              <li key={item.key} className="flex flex-col gap-3 py-5">
                <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                  <FormField
                    id={boxId(index, 'label')}
                    label={
                      <>
                        Criterion<span className="sr-only"> {index + 1}</span>
                      </>
                    }
                    error={form.errorFor(boxId(index, 'label'))}
                    className="min-w-64 flex-1"
                  >
                    <Input
                      value={item.label}
                      autoComplete="off"
                      onChange={(event) => {
                        edit(item.key, { label: event.currentTarget.value });
                      }}
                    />
                  </FormField>
                  <FormField
                    id={boxId(index, 'weight')}
                    label={
                      <>
                        Weight<span className="sr-only"> for {nameOf(item, index)}</span>
                      </>
                    }
                    error={form.errorFor(boxId(index, 'weight'))}
                    className="w-28"
                  >
                    <Input
                      value={item.weight}
                      inputMode="numeric"
                      autoComplete="off"
                      readOnly={locked}
                      className="tabular-nums read-only:bg-sunken read-only:text-muted"
                      onChange={(event) => {
                        edit(item.key, { weight: event.currentTarget.value });
                      }}
                    />
                  </FormField>
                  <FormField
                    id={boxId(index, 'scaleMin')}
                    label={
                      <>
                        Lowest score<span className="sr-only"> for {nameOf(item, index)}</span>
                      </>
                    }
                    error={form.errorFor(boxId(index, 'scaleMin'))}
                    className="w-28"
                  >
                    <Input
                      value={item.scaleMin}
                      inputMode="numeric"
                      autoComplete="off"
                      readOnly={locked}
                      className="tabular-nums read-only:bg-sunken read-only:text-muted"
                      onChange={(event) => {
                        edit(item.key, { scaleMin: event.currentTarget.value });
                      }}
                    />
                  </FormField>
                  <FormField
                    id={boxId(index, 'scaleMax')}
                    label={
                      <>
                        Highest score<span className="sr-only"> for {nameOf(item, index)}</span>
                      </>
                    }
                    error={form.errorFor(boxId(index, 'scaleMax'))}
                    className="w-28"
                  >
                    <Input
                      value={item.scaleMax}
                      inputMode="numeric"
                      autoComplete="off"
                      readOnly={locked}
                      className="tabular-nums read-only:bg-sunken read-only:text-muted"
                      onChange={(event) => {
                        edit(item.key, { scaleMax: event.currentTarget.value });
                      }}
                    />
                  </FormField>
                  <div className="flex gap-1">
                    <Button
                      id={boxId(index, 'up')}
                      variant="quiet"
                      aria-disabled={index === 0 || undefined}
                      onClick={() => {
                        move(index, -1);
                      }}
                    >
                      Move up<span className="sr-only"> {nameOf(item, index)}</span>
                    </Button>
                    <Button
                      id={boxId(index, 'down')}
                      variant="quiet"
                      aria-disabled={index === items.length - 1 || undefined}
                      onClick={() => {
                        move(index, 1);
                      }}
                    >
                      Move down<span className="sr-only"> {nameOf(item, index)}</span>
                    </Button>
                    {!locked && (
                      <Button
                        variant="quiet"
                        onClick={() => {
                          remove(index);
                        }}
                      >
                        Remove<span className="sr-only"> {nameOf(item, index)}</span>
                      </Button>
                    )}
                  </div>
                </div>
                <FormField
                  id={boxId(index, 'guidance')}
                  label={
                    <>
                      Guidance for reviewers
                      <span className="sr-only"> on {nameOf(item, index)}</span>
                    </>
                  }
                  optional
                  error={form.errorFor(boxId(index, 'guidance'))}
                >
                  <Textarea
                    rows={2}
                    className="resize-y"
                    value={item.guidance}
                    onChange={(event) => {
                      edit(item.key, { guidance: event.currentTarget.value });
                    }}
                  />
                </FormField>
                <ScoreWords
                  item={item}
                  index={index}
                  name={nameOf(item, index)}
                  locked={locked}
                  error={form.errorFor(boxId(index, 'scoreWords'))}
                  onChange={(words) => {
                    edit(item.key, { words });
                  }}
                />
              </li>
            ))}
          </ol>
        )}
        {!locked && (
          <div className="flex flex-col items-start gap-1">
            <Button
              id="add-criterion"
              aria-disabled={items.length >= MAX_CRITERIA || undefined}
              aria-describedby="criteria-limit"
              onClick={add}
            >
              Add criterion
            </Button>
            <p id="criteria-limit" className="text-sm text-muted">
              A rubric has up to {MAX_CRITERIA} criteria.
            </p>
          </div>
        )}
      </section>
      <section aria-labelledby="questions-heading" className="flex flex-col gap-2">
        <h2 id="questions-heading" className="text-lg font-semibold tracking-tight text-ink">
          Questions answered in words
        </h2>
        <p className="text-body text-muted">
          Ask reviewers for their view in their own words, such as what they would ask the
          applicant. Answers are never scored and do not count towards the total. Staff who assign
          reviews read them beside the scores.
        </p>
        {questions.length === 0 ? (
          <p className="text-body text-muted">No questions at this stage.</p>
        ) : (
          <ol role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
            {questions.map((item, index) => (
              <li key={item.key} className="flex flex-col gap-3 py-5">
                <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                  <FormField
                    id={questionBoxId(index, 'label')}
                    label={
                      <>
                        Question<span className="sr-only"> {index + 1}</span>
                      </>
                    }
                    error={form.errorFor(questionBoxId(index, 'label'))}
                    className="min-w-64 flex-1"
                  >
                    <Input
                      value={item.label}
                      autoComplete="off"
                      maxLength={200}
                      onChange={(event) => {
                        editQuestion(item.key, { label: event.currentTarget.value });
                      }}
                    />
                  </FormField>
                  <div className="flex gap-1">
                    <Button
                      id={questionBoxId(index, 'up')}
                      variant="quiet"
                      aria-disabled={index === 0 || undefined}
                      onClick={() => {
                        moveQuestion(index, -1);
                      }}
                    >
                      Move up<span className="sr-only"> {questionName(item, index)}</span>
                    </Button>
                    <Button
                      id={questionBoxId(index, 'down')}
                      variant="quiet"
                      aria-disabled={index === questions.length - 1 || undefined}
                      onClick={() => {
                        moveQuestion(index, 1);
                      }}
                    >
                      Move down<span className="sr-only"> {questionName(item, index)}</span>
                    </Button>
                    <Button
                      variant="quiet"
                      onClick={() => {
                        removeQuestion(index);
                      }}
                    >
                      Remove<span className="sr-only"> {questionName(item, index)}</span>
                    </Button>
                  </div>
                </div>
                <FormField
                  id={questionBoxId(index, 'guidance')}
                  label={
                    <>
                      Guidance for reviewers
                      <span className="sr-only"> on {questionName(item, index)}</span>
                    </>
                  }
                  optional
                  error={form.errorFor(questionBoxId(index, 'guidance'))}
                >
                  <Textarea
                    rows={2}
                    className="resize-y"
                    value={item.guidance}
                    onChange={(event) => {
                      editQuestion(item.key, { guidance: event.currentTarget.value });
                    }}
                  />
                </FormField>
                <Checkbox
                  id={questionBoxId(index, 'required')}
                  label={`Reviewers must answer ${questionName(item, index)} before they submit`}
                  checked={item.required}
                  onCheckedChange={(required) => {
                    editQuestion(item.key, { required });
                  }}
                />
              </li>
            ))}
          </ol>
        )}
        <div className="flex flex-col items-start gap-1">
          <Button
            id="add-question"
            aria-disabled={questions.length >= MAX_QUESTIONS || undefined}
            aria-describedby="questions-limit"
            onClick={addQuestion}
          >
            Add question
          </Button>
          <p id="questions-limit" className="text-sm text-muted">
            A stage has up to {MAX_QUESTIONS} questions answered in words.
          </p>
        </div>
      </section>
      <FormFooter
        save="Save rubric"
        pending={form.pending}
        back="Back to round"
        backTo={roundPath(roundId)}
        saved={done && 'Rubric saved.'}
      />
      <ConfirmDialog
        open={asking}
        title="Does each score already given still fit?"
        description={
          <>
            <p>
              Scores stay as they were given, and will show under the new wording. Use this to
              correct the words, not to ask for something different.
            </p>
            <ul className="mt-3 flex list-disc flex-col gap-1 pl-5">
              {reworded.map(({ key, was, now }) => (
                <li key={key}>
                  {was === now ? `The guidance for “${now}”` : `“${was}” becomes “${now}”`}
                </li>
              ))}
            </ul>
            <p className="mt-3">
              Reviewers who have not submitted are told what changed. Reviews already submitted
              cannot be changed.
            </p>
          </>
        }
        confirm="Save the new wording"
        cancel="Keep editing"
        onConfirm={() => {
          setAsking(false);
          agreed.current = true;
          page.current?.requestSubmit();
        }}
        onClose={() => {
          setAsking(false);
        }}
      />
      <CopyRubricDialog
        open={copying}
        stageId={stage.id}
        replaces={items.length > 0 || questions.length > 0}
        onUse={use}
        onClose={() => {
          setCopying(false);
        }}
      />
    </form>
  );
}

/** A round with its stages, and the funder's own kinds of review by key. */
async function loadRubric(roundId: string) {
  const [round, { kinds }] = await Promise.all([loadRound(roundId), call(listReviewKindNames, {})]);
  return { ...round, kinds: new Map(kinds.map((kind) => [kind.key, kind])) };
}

function Rubric({ roundId, stageId }: { roundId: string; stageId: string }) {
  const { state, retry } = useLoad(loadRubric, roundId);
  const loaded = state.status === 'ready' ? state.value : null;
  const stage = loaded?.stages.find(({ id }) => id === stageId);
  useRecordTitle(loaded && stage ? `${loaded.round.title}, ${stage.name}` : null);

  return (
    <>
      <PageHeader
        breadcrumbs={
          loaded && stage
            ? [
                { label: 'Programmes', to: PROGRAMMES_PATH },
                { label: loaded.programme.title, to: programmePath(loaded.programme.id) },
                { label: loaded.round.title, to: roundPath(roundId) },
                { label: `Rubric for ${stage.name}` },
              ]
            : undefined
        }
        title={stage ? `Rubric for ${stage.name}` : 'Rubric'}
        description="Reviewers score each application on these criteria, and answer any questions in their own words. The weights decide how much each criterion counts towards the total."
      />
      <WhenLoaded state={state} label="Loading the rubric" retry={retry}>
        {({ stages, kinds }) => {
          const found = stages.find(({ id }) => id === stageId);
          return found === undefined ? (
            <EmptyState
              title="We cannot find this stage"
              action={<LinkButton to={roundPath(roundId)}>Back to round</LinkButton>}
            >
              <p>It may have been removed from the round. Open the round to see its stages.</p>
            </EmptyState>
          ) : (
            <RubricEditor roundId={roundId} stage={found} ownKinds={kinds} />
          );
        }}
      </WhenLoaded>
    </>
  );
}

export default function RubricPage() {
  return (
    <ManagePage title="Rubric">
      <Rubric roundId={useParam('roundId')} stageId={useParam('stageId')} />
    </ManagePage>
  );
}
