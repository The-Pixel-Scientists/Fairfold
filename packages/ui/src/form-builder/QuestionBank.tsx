// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The question bank inside the form builder (issue 196). A question can be
// saved to the bank, which links it, and a banked question can be added to
// any form as a linked copy, so its answers are compared with every other
// form that asks it. The editor shows both only to a member who may manage
// the bank; the server checks every call.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import type { Question } from '@pixel-scientists/domain/forms';
import {
  listBankQuestions,
  saveBankQuestion,
  type BankQuestion,
} from '@pixel-scientists/domain/platform/questions';
import { useEffect, useMemo, useState } from 'react';

import { Button } from '../Button.tsx';
import { Dialog } from '../dialog/index.ts';
import { FormField, Input, Select } from '../FormField.tsx';
import { Settings } from './Settings.tsx';
import { kindOf } from './draft.ts';
import { typeLabel } from './words.ts';

const problemText = (error: unknown) =>
  error instanceof ProblemError
    ? error.detail
    : 'The question bank could not be reached. Try again.';

/** Saves the question to the bank, or says it came from there and can stop being compared. */
export function BankSettings({
  question,
  onChange,
}: {
  question: Question;
  onChange: (question: Question) => void;
}) {
  const [topic, setTopic] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [problem, setProblem] = useState<string | null>(null);

  if (question.bankQuestion !== undefined) {
    return (
      <Settings heading="Question bank">
        <p className="text-body text-muted">
          {state === 'saved' ? 'Saved to the question bank. ' : 'From the question bank. '}
          Its answers are compared with every other form that asks it. Changing its type stops that.
        </p>
        <Button
          className="self-start"
          onClick={() => {
            const next = { ...question };
            delete next.bankQuestion;
            setState('idle');
            onChange(next);
          }}
        >
          Stop comparing this question
        </Button>
      </Settings>
    );
  }

  return (
    <Settings heading="Question bank">
      <p className="text-body text-muted">
        Save it to reuse in other forms and compare the answers across programmes.
      </p>
      <FormField
        id="bank-topic"
        label="Topic"
        optional
        hint="Groups the bank, such as About your organisation."
      >
        <Input
          value={topic}
          maxLength={80}
          autoComplete="off"
          onChange={(event) => {
            setTopic(event.currentTarget.value);
          }}
        />
      </FormField>
      {problem !== null && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <Button
        className="self-start"
        aria-disabled={state === 'busy' || undefined}
        onClick={() => {
          if (state === 'busy') return;
          setState('busy');
          setProblem(null);
          const trimmed = topic.trim();
          call(saveBankQuestion, {
            body: { question, topic: trimmed === '' ? null : trimmed },
          }).then(
            (saved) => {
              setState('saved');
              onChange({ ...question, bankQuestion: saved.id });
            },
            (error: unknown) => {
              setState('idle');
              setProblem(problemText(error));
            },
          );
        }}
      >
        Save to question bank
      </Button>
    </Settings>
  );
}

/** Picks a question from the bank to add to the section, by search and topic. */
export function AddFromBank({
  open,
  asked,
  onAdd,
  onClose,
}: {
  open: boolean;
  /** Banked questions the form asks already, which cannot be added twice. */
  asked: ReadonlySet<string>;
  onAdd: (question: BankQuestion) => void;
  onClose: () => void;
}) {
  const [bank, setBank] = useState<BankQuestion[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [topic, setTopic] = useState('');

  useEffect(() => {
    if (!open) return;
    let live = true;
    call(listBankQuestions, {}).then(
      (result) => {
        if (!live) return;
        setProblem(null);
        setBank(result.questions.filter((question) => !question.retired));
      },
      (error: unknown) => {
        if (live) setProblem(problemText(error));
      },
    );
    return () => {
      live = false;
    };
  }, [open]);

  const topics = useMemo(
    () =>
      [
        ...new Set((bank ?? []).flatMap((item) => (item.topic === null ? [] : [item.topic]))),
      ].sort(),
    [bank],
  );
  const words = search.trim().toLowerCase();
  const shown = (bank ?? []).filter(
    (item) =>
      (topic === '' || item.topic === topic) &&
      (words === '' ||
        item.question.label.toLowerCase().includes(words) ||
        (item.topic ?? '').toLowerCase().includes(words)),
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Add from the question bank"
      description="The form gets its own copy, linked so the answers can be compared. Change its wording here if you need to."
      wide
      actions={
        <Button data-autofocus onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
          <FormField id="bank-search" label="Search the bank">
            <Input
              type="search"
              value={search}
              autoComplete="off"
              onChange={(event) => {
                setSearch(event.currentTarget.value);
              }}
            />
          </FormField>
          <FormField id="bank-topic-filter" label="Topic">
            <Select
              value={topic}
              onChange={(event) => {
                setTopic(event.currentTarget.value);
              }}
            >
              <option value="">All topics</option>
              {topics.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        {problem !== null && (
          <p role="alert" className="text-body text-danger">
            {problem}
          </p>
        )}
        {bank === null && problem === null && <p className="text-body text-muted">Loading…</p>}
        {bank !== null && shown.length === 0 && (
          <p className="text-body text-muted">
            {bank.length === 0
              ? 'The bank is empty. Save a question to it from any form to start it.'
              : 'No question in the bank matches. Try other words or another topic.'}
          </p>
        )}
        {shown.length > 0 && (
          <ul
            aria-label="Questions in the bank"
            className="flex max-h-[26rem] flex-col divide-y divide-divider overflow-y-auto border-y border-divider"
          >
            {shown.map((item) => {
              const already = asked.has(item.id);
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-medium break-words text-ink">{item.question.label}</span>
                    <span className="text-sm text-muted">
                      {typeLabel(kindOf(item.question))}
                      {item.topic === null ? '' : ` · ${item.topic}`}
                    </span>
                  </span>
                  {already ? (
                    <span className="text-sm text-muted">Already in this form</span>
                  ) : (
                    <Button
                      onClick={() => {
                        onAdd(item);
                      }}
                    >
                      Add <span className="sr-only">{item.question.label}</span>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
