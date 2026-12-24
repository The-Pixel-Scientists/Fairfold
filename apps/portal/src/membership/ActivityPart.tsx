// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a member did to develop: a form to log it, and the year's list, each
// with what they learned and the evidence they keep with it.

import { apiBasePath, upload } from '@pixel-scientists/domain/api';
import { MAX_FILE_BYTES, fileTypes } from '@pixel-scientists/domain/files';
import { editableNumber, plainNumber } from '@pixel-scientists/domain/platform';
import {
  MAX_EVIDENCE,
  addMyEvidence,
  formatAmount,
  formatDay,
  getMyEvidence,
  logMyActivity,
  removeMyActivity,
  removeMyEvidence,
  saveMyActivity,
} from '@pixel-scientists/membership/contracts';
import type {
  Activity,
  ActivityInput,
  MyDevelopment,
} from '@pixel-scientists/membership/contracts';
import {
  Button,
  ErrorSummary,
  FileQuestion,
  FormField,
  Input,
  Select,
  Textarea,
  useLeaveGuard,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../api.ts';
import { helpers } from '../apply/helpers.ts';
import { Paragraphs } from '../apply/parts.tsx';
import { useOwnFiles } from '../own/files.ts';
import { AskFirst, Card, naming, refuseFields } from '../own/parts.tsx';

/** Makes one change to the record, and says what it did. */
export type ChangeRecord = (change: () => Promise<MyDevelopment>, done: string) => Promise<boolean>;

/** An event the activity is logged from. */
export interface FromEvent {
  bookingId: string;
  title: string;
  doneOn: string;
}

const lastPart = (field: string): string => field.split('.').at(-1) ?? field;

/** Logs something new, or changes what was logged. */
export function ActivityForm({
  record,
  activity,
  event,
  onSaved,
  onCancel,
}: {
  record: MyDevelopment;
  /** The activity being changed; none to log a new one. */
  activity: Activity | null;
  /** The event it comes from, when they came here from their events. */
  event?: FromEvent | null;
  onSaved: (record: MyDevelopment, done: string) => void;
  onCancel: () => void;
}) {
  const { kinds, today } = record;
  const { unit, startsOn, endsOn, plan } = record.year;
  // A past year's record opens on its last day, not on one it would refuse.
  const latest = today < endsOn ? today : endsOn;
  const [draft, setDraft] = useState({
    doneOn: activity?.doneOn ?? event?.doneOn ?? latest,
    kindId: activity?.kind.id ?? (kinds.length === 1 ? (kinds[0]?.id ?? '') : ''),
    title: activity?.title ?? event?.title ?? '',
    amount: activity === null ? '' : editableNumber(activity.amount),
    learned: activity?.learned ?? '',
    goalId: activity?.goalId ?? '',
  });
  const set = (key: keyof typeof draft) => (change: { currentTarget: { value: string } }) => {
    setDraft({ ...draft, [key]: change.currentTarget.value });
  };
  // One the organisation has stopped using still shows on what was logged as it.
  const shown =
    activity === null || kinds.some(({ id }) => id === activity.kind.id)
      ? kinds
      : [...kinds, activity.kind];
  const goals = plan?.goals ?? [];
  const form = useSubmit(
    ['title', 'doneOn', 'kindId', 'amount', 'learned', 'goalId'],
    naming(lastPart, async () => {
      const amount = Number(plainNumber(draft.amount) ?? Number.NaN);
      refuseFields([
        ...(draft.kindId === '' ? [{ field: 'kindId', message: 'Choose what kind it was.' }] : []),
        ...(Number.isNaN(amount)
          ? [{ field: 'amount', message: `Enter a number, such as ${editableNumber(1.5)}.` }]
          : []),
      ]);
      const body: ActivityInput = {
        doneOn: draft.doneOn,
        kindId: draft.kindId,
        title: draft.title,
        amount,
        learned: draft.learned,
        goalId: draft.goalId === '' ? null : draft.goalId,
        bookingId: event?.bookingId ?? null,
      };
      const next =
        activity === null
          ? await callApi(logMyActivity, { body })
          : await callApi(saveMyActivity, { params: { activityId: activity.id }, body });
      onSaved(
        next,
        activity === null
          ? `${draft.title.trim()} is logged. You can add evidence to it in the list.`
          : `${draft.title.trim()} is saved.`,
      );
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField id="title" label="What did you do?" error={form.errorFor('title')}>
        <Input autoComplete="off" maxLength={200} value={draft.title} onChange={set('title')} />
      </FormField>
      <FormField id="kindId" label="What kind was it?" error={form.errorFor('kindId')}>
        <Select value={draft.kindId} onChange={set('kindId')}>
          <option value="">Choose one</option>
          {shown.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="doneOn" label="When?" error={form.errorFor('doneOn')}>
        <Input
          type="date"
          min={activity === null ? undefined : startsOn}
          max={today}
          value={draft.doneOn}
          onChange={set('doneOn')}
        />
      </FormField>
      <FormField
        id="amount"
        label={unit === '' ? 'How much?' : `How many ${unit}?`}
        error={form.errorFor('amount')}
      >
        <Input
          inputMode="decimal"
          autoComplete="off"
          className="max-w-24"
          value={draft.amount}
          onChange={set('amount')}
        />
      </FormField>
      <FormField
        id="learned"
        label="What did you learn, and what will you do with it? (optional)"
        error={form.errorFor('learned')}
      >
        <Textarea rows={5} maxLength={4000} value={draft.learned} onChange={set('learned')} />
      </FormField>
      {goals.length > 0 && (
        <FormField
          id="goalId"
          label="Did it help with a goal? (optional)"
          error={form.errorFor('goalId')}
        >
          <Select value={draft.goalId} onChange={set('goalId')}>
            <option value="">None of them</option>
            {goals.map(({ id, words }) => (
              <option key={id} value={id}>
                {words}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button
          type="submit"
          variant="primary"
          className="w-full sm:w-auto"
          aria-disabled={form.pending || undefined}
        >
          {activity === null ? 'Log it' : 'Save changes'}
        </Button>
        <Button className="w-full sm:w-auto" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const fileHref = (activityId: string, fileId: string): string =>
  `${apiBasePath}${getMyEvidence.path
    .replace(':activityId', encodeURIComponent(activityId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

/** The files kept with one activity, sent and taken out one at a time. */
function useEvidence({ id, files }: Activity) {
  const attached = useOwnFiles(
    {
      send: async (fieldId, file, options) => ({
        fieldId,
        ...(await upload(addMyEvidence, { params: { activityId: id } }, file, options)),
      }),
      remove: (fileId) => callApi(removeMyEvidence, { params: { activityId: id, fileId } }),
      hrefFor: (fileId) => fileHref(id, fileId),
    },
    files.map((file) => ({ ...file, fieldId: id })),
  );
  useLeaveGuard(
    attached.uploading,
    'A file is still being added. If you leave this page, it will not be.',
  );
  return attached;
}

function Evidence({
  id,
  attached,
  open,
}: {
  id: string;
  attached: ReturnType<typeof useEvidence>;
  open: boolean;
}) {
  const [refused, setRefused] = useState<readonly string[]>([]);
  return (
    <>
      <FileQuestion
        field={{
          id,
          type: 'file',
          label: 'Evidence',
          hint: 'Such as a certificate or your notes.',
          required: false,
          allowedTypes: [...fileTypes],
          maxBytes: MAX_FILE_BYTES,
          maxFiles: MAX_EVIDENCE,
        }}
        files={{ ...attached.form, readOnly: !open }}
        errors={refused}
        onRefused={setRefused}
        helpers={helpers}
      />
      {attached.removeFailed && (
        <p role="alert" className="text-body font-medium text-danger">
          We could not take the file out. Check your connection and try again.
        </p>
      )}
    </>
  );
}

export function ActivityCard({
  activity,
  record,
  pending,
  run,
  onChange,
}: {
  activity: Activity;
  record: MyDevelopment;
  pending: boolean;
  run: ChangeRecord;
  onChange: () => void;
}) {
  const { title, learned } = activity;
  const goal = record.year.plan?.goals.find(({ id }) => id === activity.goalId);
  const attached = useEvidence(activity);
  const [adding, setAdding] = useState(false);
  const showsFiles = adding || attached.form.files.length > 0;
  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{title}</h3>
        <p className="text-body text-muted">
          {[
            formatDay(activity.doneOn),
            activity.kind.name,
            formatAmount(activity.amount, record.year.unit),
          ].join(', ')}
        </p>
        {goal !== undefined && (
          <p className="text-body text-muted [overflow-wrap:anywhere]">{`For your goal: ${goal.words}`}</p>
        )}
      </div>
      {learned !== '' && (
        <div className="flex flex-col gap-3">
          <Paragraphs text={learned} />
        </div>
      )}
      {showsFiles && <Evidence id={activity.id} attached={attached} open={record.open} />}
      {record.open && (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {!showsFiles && (
            <Button
              className="w-full sm:w-auto"
              onClick={() => {
                setAdding(true);
              }}
            >
              Add evidence <span className="sr-only">for {title}</span>
            </Button>
          )}
          <Button className="w-full sm:w-auto" onClick={onChange}>
            Change <span className="sr-only">{title}</span>
          </Button>
          <AskFirst
            label="Remove"
            about={title}
            title={`Remove ${title}?`}
            description="It comes out of your record, along with any evidence you added to it."
            confirm="Remove it"
            keep="Keep it"
            pending={pending}
            action={() =>
              run(
                () => callApi(removeMyActivity, { params: { activityId: activity.id } }),
                `${title} is removed.`,
              )
            }
          />
        </div>
      )}
    </Card>
  );
}
