// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round's reminders: which go out by themselves, when, and in what words.
// Drafts are reminded before the round closes, reviewers once a review is
// overdue, grantees when a progress report opens and once it is overdue, and whoever asked for
// a report is told when it reaches the round's escalate step. The hourly scan
// sends them; nobody presses Send. Words that change become a new version of
// the programme's reminder email for that kind.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  PageHeader,
  Panel,
  Textarea,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import {
  getReminderSetting,
  MAX_DRAFT_REMINDERS,
  reminderMergeFields,
  reminderMergeFieldsFor,
  saveReminderSetting,
} from '../../contracts/index.ts';
import type {
  ReminderEmail,
  ReminderKind,
  ReminderMergeField,
  ReminderSetting,
  ReminderSettingAnswer,
  Round,
} from '../../contracts/index.ts';
import { FormFooter } from './FormFooter.tsx';
import { loadRound } from './loaders.ts';
import { ManagePage, useParam } from './Page.tsx';
import { PROGRAMMES_PATH, programmePath, roundPath } from './paths.ts';
import { naming } from './problems.ts';

type Part = 'draft' | 'review' | 'opening' | 'report' | 'escalation';

const kindOf: Record<Part, ReminderKind> = {
  draft: 'draft_closing',
  review: 'review_overdue',
  opening: 'report_open',
  report: 'report_overdue',
  escalation: 'report_escalated',
};

interface Words {
  templateId: string | null;
  subject: string;
  body: string;
}

interface Values {
  draft: { enabled: boolean; days: string[]; words: Words };
  review: { enabled: boolean; after: string; every: string; words: Words };
  opening: { enabled: boolean; words: Words };
  report: { enabled: boolean; every: string; words: Words };
  escalation: { enabled: boolean; words: Words };
}

const wordsOf = (templateId: string | null, email: ReminderEmail): Words => ({
  templateId,
  subject: email.subject,
  body: email.body,
});

const valuesOf = ({ setting, defaults }: ReminderSettingAnswer): Values => {
  const days = setting?.draft.daysBefore.map(String) ?? ['7', '1'];
  return {
    draft: {
      enabled: setting?.draft.enabled ?? false,
      days: Array.from({ length: MAX_DRAFT_REMINDERS }, (_, index) => days[index] ?? ''),
      words: wordsOf(
        setting?.draft.templateId ?? null,
        setting?.draft.email ?? defaults.draft_closing,
      ),
    },
    review: {
      enabled: setting?.review.enabled ?? false,
      after: String(setting?.review.overdueAfterDays ?? 14),
      every: String(setting?.review.repeatEveryDays ?? 7),
      words: wordsOf(
        setting?.review.templateId ?? null,
        setting?.review.email ?? defaults.review_overdue,
      ),
    },
    opening: {
      enabled: setting?.opening.enabled ?? false,
      words: wordsOf(
        setting?.opening.templateId ?? null,
        setting?.opening.email ?? defaults.report_open,
      ),
    },
    report: {
      enabled: setting?.report.enabled ?? false,
      every: String(setting?.report.repeatEveryDays ?? 7),
      words: wordsOf(
        setting?.report.templateId ?? null,
        setting?.report.email ?? defaults.report_overdue,
      ),
    },
    escalation: {
      enabled: setting?.escalation.enabled ?? false,
      words: wordsOf(
        setting?.escalation.templateId ?? null,
        setting?.escalation.email ?? defaults.report_escalated,
      ),
    },
  };
};

const same = (a: Values, b: Values) => JSON.stringify(a) === JSON.stringify(b);

const id = (part: Part, name: string) => `${part}-${name}`;

const FIELDS = [
  id('draft', 'enabled'),
  ...Array.from({ length: MAX_DRAFT_REMINDERS }, (_, index) =>
    id('draft', `days-${String(index)}`),
  ),
  id('draft', 'subject'),
  id('draft', 'body'),
  id('review', 'enabled'),
  id('review', 'after'),
  id('review', 'every'),
  id('review', 'subject'),
  id('review', 'body'),
  id('opening', 'enabled'),
  id('opening', 'subject'),
  id('opening', 'body'),
  id('report', 'enabled'),
  id('report', 'every'),
  id('report', 'subject'),
  id('report', 'body'),
  id('escalation', 'enabled'),
  id('escalation', 'subject'),
  id('escalation', 'body'),
];

/** `body.report.email.subject` is the report email's subject box; a missing email is its subject. */
function boxFor(field: string): string {
  const [part = 'draft', name, inner] = field.replace(/^body\./, '').split('.');
  const known = part as Part;
  if (name === 'email') return id(known, inner === 'body' ? 'body' : 'subject');
  if (name === 'templateId') return id(known, 'subject');
  if (name === 'daysBefore') return id(known, 'days-0');
  if (name === 'overdueAfterDays') return id(known, 'after');
  if (name === 'repeatEveryDays') return id(known, 'every');
  return id(known, 'enabled');
}

const whole = (text: string) => (text.trim() === '' ? Number.NaN : Number(text));

/**
 * A part's email for the API: its words when they are to be used or were
 * changed, so a switched-off reminder nobody touched writes no template.
 */
function emailFor(enabled: boolean, words: Words, before: Words) {
  const changed = words.subject !== before.subject || words.body !== before.body;
  return enabled || changed
    ? { templateId: words.templateId, email: { subject: words.subject, body: words.body } }
    : { templateId: words.templateId };
}

function bodyOf(values: Values, saved: Values) {
  return {
    draft: {
      enabled: values.draft.enabled,
      daysBefore: values.draft.days.filter((day) => day.trim() !== '').map(whole),
      ...emailFor(values.draft.enabled, values.draft.words, saved.draft.words),
    },
    review: {
      enabled: values.review.enabled,
      overdueAfterDays: whole(values.review.after),
      repeatEveryDays: whole(values.review.every),
      ...emailFor(values.review.enabled, values.review.words, saved.review.words),
    },
    opening: {
      enabled: values.opening.enabled,
      ...emailFor(values.opening.enabled, values.opening.words, saved.opening.words),
    },
    report: {
      enabled: values.report.enabled,
      repeatEveryDays: whole(values.report.every),
      ...emailFor(values.report.enabled, values.report.words, saved.report.words),
    },
    escalation: {
      enabled: values.escalation.enabled,
      ...emailFor(values.escalation.enabled, values.escalation.words, saved.escalation.words),
    },
  };
}

/** The subject and text of one kind of reminder, with its merge fields to add at the cursor. */
function EmailFields({
  part,
  words,
  errorFor,
  onChange,
}: {
  part: Part;
  words: Words;
  errorFor: (field: string) => string | undefined;
  onChange: (words: Words, announce?: string) => void;
}) {
  const last = useRef<'subject' | 'body'>('body');
  const caret = useRef<{ box: string; at: number } | null>(null);

  useEffect(() => {
    if (caret.current === null) return;
    const box = document.getElementById(caret.current.box);
    if (box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement) {
      box.focus();
      box.setSelectionRange(caret.current.at, caret.current.at);
    }
    caret.current = null;
  }, [words]);

  function insert(field: ReminderMergeField) {
    const which = last.current;
    const boxId = id(part, which);
    const box = document.getElementById(boxId);
    const text = words[which];
    const target =
      box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement ? box : null;
    const start = target?.selectionStart ?? text.length;
    const end = target?.selectionEnd ?? start;
    const merge = `{{${field}}}`;
    caret.current = { box: boxId, at: start + merge.length };
    onChange(
      { ...words, [which]: text.slice(0, start) + merge + text.slice(end) },
      `${reminderMergeFields[field]} added to the ${which === 'subject' ? 'subject' : 'text'}`,
    );
  }

  return (
    <>
      <FormField id={id(part, 'subject')} label="Subject" error={errorFor(id(part, 'subject'))}>
        <Input
          value={words.subject}
          autoComplete="off"
          onFocus={() => {
            last.current = 'subject';
          }}
          onChange={(event) => {
            onChange({ ...words, subject: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField id={id(part, 'body')} label="Text of the email" error={errorFor(id(part, 'body'))}>
        <Textarea
          rows={8}
          value={words.body}
          onFocus={() => {
            last.current = 'body';
          }}
          onChange={(event) => {
            onChange({ ...words, body: event.currentTarget.value });
          }}
        />
      </FormField>
      <div role="group" aria-label="Merge fields">
        <p className="text-sm text-muted">
          Add a merge field where your cursor is. It becomes the details of the person the email
          goes to when it is sent.
        </p>
        <ul role="list" className="mt-1 flex flex-wrap gap-1">
          {reminderMergeFieldsFor[kindOf[part]].map((field) => (
            <li key={field}>
              <Button
                variant="secondary"
                className="min-h-target"
                onClick={() => {
                  insert(field);
                }}
              >
                {reminderMergeFields[field]}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/** One kind of reminder: its switch, its timing and, while it is on, its words. */
function Section({
  part,
  title,
  about,
  switchLabel,
  enabled,
  onEnabled,
  timing,
  words,
  errorFor,
  onWords,
}: {
  part: Part;
  title: string;
  about: ReactNode;
  switchLabel: string;
  enabled: boolean;
  onEnabled: (enabled: boolean) => void;
  timing?: ReactNode;
  words: Words;
  errorFor: (field: string) => string | undefined;
  onWords: (words: Words, announce?: string) => void;
}) {
  return (
    <Panel title={title}>
      <p className="-mt-2 max-w-prose text-body text-muted">{about}</p>
      <Checkbox
        id={id(part, 'enabled')}
        label={switchLabel}
        checked={enabled}
        onCheckedChange={onEnabled}
        className="justify-start"
      />
      {enabled && (
        <>
          {timing}
          <EmailFields part={part} words={words} errorFor={errorFor} onChange={onWords} />
        </>
      )}
    </Panel>
  );
}

function DaysBox({
  boxId,
  label,
  hint,
  value,
  error,
  optional,
  onChange,
}: {
  boxId: string;
  label: string;
  hint?: string;
  value: string;
  error: string | undefined;
  optional?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <FormField id={boxId} label={label} hint={hint} error={error} optional={optional}>
      <Input
        value={value}
        inputMode="numeric"
        autoComplete="off"
        className="max-w-24"
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

function ReminderEditor({ round, answer }: { round: Round; answer: ReminderSettingAnswer }) {
  const [saved, setSaved] = useState(() => valuesOf(answer));
  const [values, setValues] = useState(saved);
  const [done, setDone] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const opened = useOpened(answer.setting);

  useLeaveGuard(!same(values, saved));

  const form = useSubmit(
    FIELDS,
    naming(boxFor, async () => {
      const body = bodyOf(values, saved);
      const setting: ReminderSetting = await opened((options) =>
        call(saveReminderSetting, { params: { roundId: round.id }, body }, options),
      );
      const next = valuesOf({ setting, defaults: answer.defaults });
      setSaved(next);
      setValues(next);
      setDone(true);
    }),
  );

  function change<P extends Part>(part: P, update: Partial<Values[P]>) {
    setDone(false);
    setValues((current) => ({ ...current, [part]: { ...current[part], ...update } }));
  }

  const words =
    (part: Part) =>
    (next: Words, announce?: string): void => {
      change(part, { words: next });
      if (announce !== undefined) setAnnouncement(announce);
    };

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <Section
        part="draft"
        title="Applications not yet submitted"
        about={`Reminds the applicant of a draft before the round closes, at the same time of day as it closes (${round.timeZone}). A draft given more time is reminded before its own closing time.`}
        switchLabel="Remind applicants before the round closes"
        enabled={values.draft.enabled}
        onEnabled={(enabled) => {
          change('draft', { enabled });
        }}
        timing={
          <fieldset className="flex flex-col gap-2">
            <legend className="text-body font-medium text-ink">Days before it closes</legend>
            <div className="flex flex-wrap gap-4">
              {values.draft.days.map((day, index) => (
                <DaysBox
                  key={String(index)}
                  boxId={id('draft', `days-${String(index)}`)}
                  label={['First reminder', 'Second reminder', 'Third reminder'][index] ?? ''}
                  optional={index > 0}
                  value={day}
                  error={form.errorFor(id('draft', `days-${String(index)}`))}
                  onChange={(value) => {
                    change('draft', {
                      days: values.draft.days.map((old, at) => (at === index ? value : old)),
                    });
                  }}
                />
              ))}
            </div>
          </fieldset>
        }
        words={values.draft.words}
        errorFor={form.errorFor}
        onWords={words('draft')}
      />
      <Section
        part="review"
        title="Reviews"
        about="Reminds a reviewer whose review is not finished, a number of days after it was given to them, then again at the interval you set, up to three times."
        switchLabel="Remind reviewers of overdue reviews"
        enabled={values.review.enabled}
        onEnabled={(enabled) => {
          change('review', { enabled });
        }}
        timing={
          <div className="flex flex-wrap gap-4">
            <DaysBox
              boxId={id('review', 'after')}
              label="Overdue after"
              hint="Days after it was given to them, 1 to 60"
              value={values.review.after}
              error={form.errorFor(id('review', 'after'))}
              onChange={(after) => {
                change('review', { after });
              }}
            />
            <DaysBox
              boxId={id('review', 'every')}
              label="Then every"
              hint="Days, 1 to 30"
              value={values.review.every}
              error={form.errorFor(id('review', 'every'))}
              onChange={(every) => {
                change('review', { every });
              }}
            />
          </div>
        }
        words={values.review.words}
        errorFor={form.errorFor}
        onWords={words('review')}
      />
      <Section
        part="opening"
        title="Progress reports opening"
        about={`Tells the grantee, once, that a progress report is ready to write, ${String(round.reportDueSoonDays)} days before it is due, when it moves to Due soon. Change when that is in the round's details.`}
        switchLabel="Tell grantees when a progress report opens"
        enabled={values.opening.enabled}
        onEnabled={(enabled) => {
          change('opening', { enabled });
        }}
        words={values.opening.words}
        errorFor={form.errorFor}
        onWords={words('opening')}
      />
      <Section
        part="report"
        title="Progress reports"
        about="Reminds the grantee the day after a progress report was due, then again at the interval you set, up to three times, until they send it."
        switchLabel="Remind grantees of overdue progress reports"
        enabled={values.report.enabled}
        onEnabled={(enabled) => {
          change('report', { enabled });
        }}
        timing={
          <DaysBox
            boxId={id('report', 'every')}
            label="Remind again every"
            hint="Days after the last reminder, 1 to 30, up to three reminders"
            value={values.report.every}
            error={form.errorFor(id('report', 'every'))}
            onChange={(every) => {
              change('report', { every });
            }}
          />
        }
        words={values.report.words}
        errorFor={form.errorFor}
        onWords={words('report')}
      />
      <Section
        part="escalation"
        title="Escalated progress reports"
        about={`Tells whoever asked for a progress report, once, on the day it is ${String(round.reportEscalateAfterDays)} days late and moves to Escalate. Change when that is in the round's details.`}
        switchLabel="Tell staff when a report is escalated"
        enabled={values.escalation.enabled}
        onEnabled={(enabled) => {
          change('escalation', { enabled });
        }}
        words={values.escalation.words}
        errorFor={form.errorFor}
        onWords={words('escalation')}
      />
      <FormFooter
        save="Save reminders"
        pending={form.pending}
        back="Back to round"
        backTo={roundPath(round.id)}
        saved={done && 'Reminders saved.'}
      />
    </form>
  );
}

/** The round, its programme and its reminder setting. */
async function loadReminderPage(roundId: string) {
  const [{ round, programme }, answer] = await Promise.all([
    loadRound(roundId),
    call(getReminderSetting, { params: { roundId } }),
  ]);
  return { round, programme, answer };
}

function Reminders({ roundId }: { roundId: string }) {
  const { state, retry } = useLoad(loadReminderPage, roundId);
  const loaded = state.status === 'ready' ? state.value : null;
  return (
    <>
      <PageHeader
        breadcrumbs={
          loaded
            ? [
                { label: 'Programmes', to: PROGRAMMES_PATH },
                { label: loaded.programme.title, to: programmePath(loaded.programme.id) },
                { label: loaded.round.title, to: roundPath(roundId) },
                { label: 'Reminders' },
              ]
            : undefined
        }
        title="Reminders"
        description="These go out by themselves every hour, to people about their own work. Nobody needs to press Send."
      />
      <WhenLoaded state={state} label="Loading the reminders" retry={retry}>
        {({ round, answer }) => <ReminderEditor round={round} answer={answer} />}
      </WhenLoaded>
    </>
  );
}

export default function RemindersPage() {
  return (
    <ManagePage title="Reminders">
      <Reminders roundId={useParam('roundId')} />
    </ManagePage>
  );
}
