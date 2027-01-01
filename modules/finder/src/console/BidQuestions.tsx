// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's questions and the answers to them. An answer can start from a
// kept one or from the organisation's profile, and is then the bid's own.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  Checkbox,
  FormField,
  Input,
  Link,
  Notice,
  Panel,
  Tag,
  Textarea,
  useCan,
  useSubmit,
} from '@pixel-scientists/ui';
import { hasChanged, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  addBidQuestions,
  findMaterial,
  limitKinds,
  orderBidQuestions,
  removeBidQuestion,
  updateBidQuestion,
} from '../contracts/index.ts';
import type { Bid, BidQuestion, Limit, Material } from '../contracts/index.ts';
import { AreaField, SelectField, whole, WholeField } from './Fields.tsx';
import { loadBid } from './loaders.ts';
import { ConfirmDialog, FormDialog, RowButton, Said } from './Page.tsx';
import { answerPath } from './paths.ts';
import { naming } from './problems.ts';
import { count, lengthOf, number } from './words.ts';

type LimitKind = (typeof limitKinds)[number] | '';
const limitWords = { words: 'words', characters: 'characters' } as const;

const limitOf = (kind: LimitKind, most: string): Limit =>
  kind === '' ? null : { kind, count: whole(most) };

/** `body.questions.3.limit.count` is about the shared limit box; `body.questions.3.question`, the questions. */
const questionField = (field: string) => {
  if (field.includes('limit')) return 'limitCount';
  return field.replace(/^body\./, '').split('.')[0] ?? field;
};

function LimitFields({
  kind,
  most,
  form,
  onChange,
}: {
  kind: LimitKind;
  most: string;
  form: Parameters<typeof SelectField>[0]['form'];
  onChange: (kind: LimitKind, most: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
      <SelectField
        id="limitKind"
        label="Limit on the answer"
        form={form}
        value={kind}
        onChange={(value) => {
          onChange(limitKinds.find((each) => each === value) ?? '', most);
        }}
      >
        <option value="">No limit</option>
        <option value="words">In words</option>
        <option value="characters">In characters</option>
      </SelectField>
      {kind !== '' && (
        <WholeField
          id="limitCount"
          label={`How many ${limitWords[kind]}`}
          form={form}
          value={most}
          onChange={(value) => {
            onChange(kind, value);
          }}
        />
      )}
    </div>
  );
}

function AddDialog({
  bidId,
  onClose,
  onSaved,
}: {
  bidId: string;
  onClose: () => void;
  onSaved: (bid: Bid) => void;
}) {
  const [text, setText] = useState('');
  const [limit, setLimit] = useState<{ kind: LimitKind; most: string }>({ kind: '', most: '' });
  const form = useSubmit(
    ['questions', 'limitKind', 'limitCount'],
    naming(questionField, async () => {
      const typed = text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '');
      const asked = typed.length === 0 ? [''] : typed;
      onSaved(
        await call(addBidQuestions, {
          params: { bidId },
          body: {
            questions: asked.map((question) => ({
              question,
              limit: limitOf(limit.kind, limit.most),
            })),
          },
        }),
      );
    }),
  );
  return (
    <FormDialog title="Add questions" submit="Add questions" form={form} onClose={onClose}>
      <AreaField
        id="questions"
        label="The funder's questions"
        hint="One to a line. You can paste them all at once."
        rows={8}
        form={form}
        value={text}
        onChange={setText}
      />
      <LimitFields
        {...limit}
        form={form}
        onChange={(kind, most) => {
          setLimit({ kind, most });
        }}
      />
    </FormDialog>
  );
}

/** Kept answers and the organisation's own profile, to start an answer from. */
function Start({ onUse }: { onUse: (text: string, versionId: string | null) => void }) {
  const [words, setWords] = useState('');
  const [found, setFound] = useState<Material | null>(null);
  const [problem, setProblem] = useState('');
  async function look() {
    const search = words.trim();
    setProblem('');
    try {
      setFound(await call(findMaterial, { query: search === '' ? {} : { search } }));
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }
  const sources = [
    ...(found?.answers.map((answer) => ({
      key: answer.versionId,
      title: answer.title,
      about: [answer.topic, answer.reviewDue ? 'due to be read again' : null]
        .filter((part) => part !== null)
        .join(', '),
      text: answer.body,
      versionId: answer.versionId,
    })) ?? []),
    ...(found?.profile?.map(({ label, text }) => ({
      key: `profile ${label}`,
      title: label,
      about: 'From your Organisation Profile',
      text,
      versionId: null,
    })) ?? []),
  ];
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-sunken p-3">
      <div className="flex flex-wrap items-end gap-3">
        <FormField
          id="material"
          label="Start from something you have kept"
          hint="Searches kept answers and your profile. Leave it empty to see them all."
          className="min-w-0 basis-72"
        >
          <Input
            type="search"
            maxLength={100}
            autoComplete="off"
            value={words}
            onChange={(event) => {
              setWords(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              // This box is inside the answer's own form, which Enter would send.
              if (event.key !== 'Enter') return;
              event.preventDefault();
              void look();
            }}
          />
        </FormField>
        <Button onClick={() => void look()}>Search</Button>
      </div>
      <Said notice="" problem={problem} />
      {found !== null && sources.length === 0 && (
        <p role="status" className="text-body text-muted">
          Nothing matches.
        </p>
      )}
      {sources.length > 0 && (
        <ul
          role="list"
          aria-label="What was found"
          className="flex max-h-72 flex-col divide-y divide-divider overflow-y-auto"
        >
          {sources.map(({ key, title, about, text, versionId }) => (
            <li key={key} className="flex flex-col gap-1 py-3 first:pt-0">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-body font-medium text-ink">{title}</p>
                <RowButton
                  about={title}
                  onClick={() => {
                    onUse(text, versionId);
                  }}
                >
                  Use
                </RowButton>
              </div>
              {about !== '' && <p className="text-sm text-muted">{about}</p>}
              <p className="line-clamp-3 text-body whitespace-pre-line text-ink">{text}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Length({ answer, limit }: { answer: string; limit: Limit }) {
  const kind = limit?.kind ?? 'words';
  const used = lengthOf(answer, kind);
  const over = limit !== null && limit.count > 0 && used > limit.count;
  return (
    <p className={over ? 'text-sm font-medium text-danger' : 'text-sm text-muted'}>
      {limit === null || limit.count < 1
        ? count(used, 'word')
        : `${number(used)} of ${number(limit.count)} ${limitWords[kind]}${
            over ? `, ${number(used - limit.count)} too many` : ''
          }`}
    </p>
  );
}

function AnswerDialog({
  bidId,
  question,
  onClose,
  onSaved,
}: {
  bidId: string;
  question: BidQuestion;
  onClose: () => void;
  onSaved: (bid: Bid) => void;
}) {
  const [draft, setDraft] = useState<{
    question: string;
    kind: LimitKind;
    most: string;
    answer: string;
    ready: boolean;
    fromVersionId: string | null;
  }>({
    question: question.question,
    kind: question.limit?.kind ?? '',
    most: String(question.limit?.count ?? ''),
    answer: question.answer ?? '',
    ready: question.ready,
    fromVersionId: question.from?.versionId ?? null,
  });
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const opened = useOpened(question);
  const form = useSubmit(
    ['question', 'limitKind', 'limitCount', 'answer', 'ready'],
    naming(questionField, async () => {
      onSaved(
        await opened((options) =>
          call(
            updateBidQuestion,
            {
              params: { bidId, questionId: question.id },
              body: {
                question: draft.question,
                limit: limitOf(draft.kind, draft.most),
                answer: draft.answer,
                ready: draft.ready,
                fromVersionId: draft.fromVersionId,
              },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog title="Answer a question" submit="Save answer" form={form} onClose={onClose}>
      <AreaField
        id="question"
        label="Question"
        rows={2}
        form={form}
        value={draft.question}
        onChange={(value) => {
          change({ question: value });
        }}
      />
      <LimitFields
        kind={draft.kind}
        most={draft.most}
        form={form}
        onChange={(kind, most) => {
          change({ kind, most });
        }}
      />
      <Start
        onUse={(text, fromVersionId) => {
          setDraft((before) => ({
            ...before,
            answer: before.answer.trim() === '' ? text : `${before.answer.trimEnd()}\n\n${text}`,
            fromVersionId: fromVersionId ?? before.fromVersionId,
          }));
        }}
      />
      <FormField
        id="answer"
        label="Answer"
        hint="Leave out names, and anything else that says who a person you help is."
        optional
        error={form.errorFor('answer')}
      >
        <Textarea
          rows={12}
          value={draft.answer}
          onChange={(event) => {
            change({ answer: event.currentTarget.value });
          }}
        />
      </FormField>
      <div>
        <Length answer={draft.answer} limit={limitOf(draft.kind, draft.most)} />
      </div>
      <Checkbox
        id="ready"
        label="This answer is ready to send"
        checked={draft.ready}
        onCheckedChange={(ready) => {
          change({ ready });
        }}
      />
    </FormDialog>
  );
}

function OneQuestion({
  number: at,
  question,
  actions,
}: {
  number: number;
  question: BidQuestion;
  actions: ReactNode;
}) {
  const { limit, answer, from } = question;
  return (
    <li className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <h3 className="max-w-prose min-w-0 text-base font-semibold break-words text-ink">
          {number(at)}. {question.question}
        </h3>
        <Tag tone={question.ready ? 'success' : 'neutral'}>
          {question.ready ? 'Ready' : answer === null ? 'Not started' : 'Being written'}
        </Tag>
      </div>
      {answer !== null && (
        <p className="max-w-prose text-body whitespace-pre-line text-ink">{answer}</p>
      )}
      {(answer !== null || limit !== null) && <Length answer={answer ?? ''} limit={limit} />}
      {from !== null && (
        <p className="text-sm text-muted">
          Started from <Link to={answerPath(from.id)}>{from.name}</Link>
          {from.newer && ', which has been rewritten since'}.
        </p>
      )}
      {actions !== null && <div className="flex flex-wrap gap-4">{actions}</div>}
    </li>
  );
}

export function BidQuestions({
  bid,
  onChanged,
}: {
  bid: Bid;
  onChanged: (bid: Bid, words: string) => void;
}) {
  const may = useCan('finder.bids.manage');
  const change = may && bid.stage.kind === 'preparing' && bid.signOff.state !== 'waiting';
  const [open, setOpen] = useState<
    { kind: 'add' } | { kind: 'answer' | 'remove'; question: BidQuestion } | null
  >(null);
  const [problem, setProblem] = useState('');
  const { questions } = bid;
  const close = () => {
    setOpen(null);
  };
  const saved = (words: string) => (after: Bid) => {
    close();
    onChanged(after, words);
  };
  async function shift(from: number) {
    const ids = questions.map(({ id }) => id);
    const [moved] = ids.splice(from, 1);
    if (moved === undefined) return;
    ids.splice(from - 1, 0, moved);
    setProblem('');
    try {
      const after = await call(
        orderBidQuestions,
        { params: { bidId: bid.id }, body: { ids } },
        { openedAt: bid.questionsUpdatedAt },
      );
      onChanged(after, `Moved to question ${String(from)}.`);
    } catch (error) {
      // Somebody else has changed the list, so show it as it is now.
      if (hasChanged(error)) {
        await loadBid(bid.id).then(
          (after) => {
            onChanged(after, '');
          },
          () => undefined,
        );
      }
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }
  const ready = questions.filter((question) => question.ready).length;
  return (
    <Panel
      title="Questions and answers"
      actions={
        change && (
          <Button
            onClick={() => {
              setOpen({ kind: 'add' });
            }}
          >
            Add questions
          </Button>
        )
      }
    >
      <Said notice="" problem={problem} />
      {may && !change && (
        <Notice
          title={bid.stage.kind === 'preparing' ? 'Waiting to be signed off' : 'As it was sent'}
        >
          {bid.stage.kind === 'preparing'
            ? 'Take the bid back under Signing off to change an answer.'
            : 'These are the answers the funder has, so they no longer change.'}
        </Notice>
      )}
      {questions.length === 0 ? (
        <p className="text-body text-muted">
          No questions yet. Paste them in from the funder&rsquo;s form, one to a line.
        </p>
      ) : (
        <>
          <p className="text-body text-muted">
            {number(ready)} of {count(questions.length, 'answer')} ready.
          </p>
          <ol role="list" className="flex flex-col divide-y divide-divider">
            {questions.map((question, index) => (
              <OneQuestion
                key={question.id}
                number={index + 1}
                question={question}
                actions={
                  change ? (
                    <>
                      <RowButton
                        about={question.question}
                        onClick={() => {
                          setOpen({ kind: 'answer', question });
                        }}
                      >
                        {question.answer === null ? 'Answer' : 'Edit'}
                      </RowButton>
                      {index > 0 && (
                        <RowButton about={question.question} onClick={() => void shift(index)}>
                          Move up
                        </RowButton>
                      )}
                      <RowButton
                        variant="dangerOutline"
                        about={question.question}
                        onClick={() => {
                          setOpen({ kind: 'remove', question });
                        }}
                      >
                        Remove
                      </RowButton>
                    </>
                  ) : null
                }
              />
            ))}
          </ol>
        </>
      )}
      {open?.kind === 'add' && (
        <AddDialog bidId={bid.id} onClose={close} onSaved={saved('Questions added.')} />
      )}
      {open?.kind === 'answer' && (
        <AnswerDialog
          bidId={bid.id}
          question={open.question}
          onClose={close}
          onSaved={saved('Answer saved.')}
        />
      )}
      {open?.kind === 'remove' && (
        <ConfirmDialog
          title="Remove this question?"
          description="Its answer goes with it. Kept answers stay as they are."
          submit="Remove question"
          tone="danger"
          action={async () => {
            await call(removeBidQuestion, {
              params: { bidId: bid.id, questionId: open.question.id },
            });
            saved('Question removed.')(await loadBid(bid.id));
          }}
          onClose={close}
        />
      )}
    </Panel>
  );
}
