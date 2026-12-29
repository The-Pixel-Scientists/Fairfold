// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people someone names to give them a reference, for a job or a grant.
// Naming someone emails nobody. Once we have written to one they stay as
// they are, since what they were told would no longer be true.

import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  Tag,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { AskFirst, naming } from './parts.tsx';
import type { Change } from './parts.tsx';

export interface RefereeDraft {
  name: string;
  email: string;
  capacity: string;
  askFirst: boolean;
}

export interface OwnReferee extends Readonly<RefereeDraft> {
  readonly id: string;
  /** Whether we have written to them. */
  readonly asked: boolean;
  /** What came of it, where the tool tells them. */
  readonly answer?: 'given' | 'declined' | null;
}

const nothing: RefereeDraft = { name: '', email: '', capacity: '', askFirst: false };

const fieldOf = (field: string): string =>
  field.startsWith('body.') ? `referee-${field.slice('body.'.length)}` : field;

function NameOne<T>({
  example,
  name,
  onNamed,
}: {
  example: string;
  name: (draft: RefereeDraft) => Promise<T>;
  onNamed: (next: T) => void;
}) {
  const [draft, setDraft] = useState(nothing);
  const form = useSubmit(
    ['referee-name', 'referee-email', 'referee-capacity'],
    naming(fieldOf, async () => {
      onNamed(await name(draft));
      setDraft(nothing);
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField id="referee-name" label="Their name" error={form.errorFor('referee-name')}>
        <Input
          autoComplete="off"
          maxLength={200}
          value={draft.name}
          onChange={(event) => {
            setDraft({ ...draft, name: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="referee-email"
        label="Their email address"
        hint="Their work address, if they have one."
        error={form.errorFor('referee-email')}
      >
        <Input
          type="email"
          autoComplete="off"
          maxLength={320}
          value={draft.email}
          onChange={(event) => {
            setDraft({ ...draft, email: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="referee-capacity"
        label="How they know you"
        hint={`Such as ${example}.`}
        error={form.errorFor('referee-capacity')}
      >
        <Input
          autoComplete="off"
          maxLength={200}
          value={draft.capacity}
          onChange={(event) => {
            setDraft({ ...draft, capacity: event.currentTarget.value });
          }}
        />
      </FormField>
      <Checkbox
        label="Tell me before you contact them"
        checked={draft.askFirst}
        onCheckedChange={(askFirst) => {
          setDraft({ ...draft, askFirst });
        }}
      />
      <div>
        <Button
          type="submit"
          variant="primary"
          className="w-full sm:w-auto"
          aria-disabled={form.pending || undefined}
        >
          Add referee
        </Button>
      </div>
    </form>
  );
}

/** What to do about the ones still to name. */
export const refereesToName = (wanted: number, named: number): string =>
  `Name ${wanted === 1 ? 'someone' : `${String(wanted)} people`} who can give you a reference${named === 0 ? '' : `. You have ${String(wanted - named)} left to name`}.`;

/** Who is named, each with a way to take them out, and the boxes to name another while one is wanted. */
export function RefereeList<T>({
  referees,
  left,
  over,
  example,
  name,
  takeOut,
  mayTakeOut = ({ asked }) => !asked,
  change,
}: {
  referees: readonly OwnReferee[];
  /** How many are still to name. */
  left: number;
  /** Nothing can change any more. */
  over: boolean;
  /** How a referee might know them, as an example. */
  example: string;
  name: (draft: RefereeDraft) => Promise<T>;
  takeOut: (refereeId: string) => Promise<T>;
  /** Anyone we have not written to, unless the tool says otherwise. */
  mayTakeOut?: (referee: OwnReferee) => boolean;
  change: Change<T>;
}) {
  return (
    <>
      {referees.length > 0 && (
        <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
          {referees.map((referee) => (
            <li
              key={referee.id}
              className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-col items-start gap-0.5 text-body">
                <p className="font-medium text-ink [overflow-wrap:anywhere]">{referee.name}</p>
                <p className="text-ink [overflow-wrap:anywhere]">{referee.capacity}</p>
                <p className="text-muted [overflow-wrap:anywhere]">{referee.email}</p>
                {referee.askFirst && !referee.asked && (
                  <p className="text-muted">We will tell you before we contact them.</p>
                )}
                {referee.asked &&
                  !referee.answer &&
                  (over ? (
                    <Tag tone="neutral">No longer needed</Tag>
                  ) : (
                    <Tag tone="info">We have asked them</Tag>
                  ))}
                {referee.answer === 'given' && <Tag tone="success">They have answered</Tag>}
                {referee.answer === 'declined' && (
                  <>
                    <Tag tone="neutral">They cannot give a reference</Tag>
                    {!over && (
                      <p className="text-muted">Take them out if you want to name someone else.</p>
                    )}
                  </>
                )}
              </div>
              {mayTakeOut(referee) && !over && (
                <AskFirst
                  label="Take out"
                  about={referee.name}
                  title={`Take out ${referee.name}?`}
                  description="We delete their name and email address. You can name someone else."
                  confirm="Take out"
                  keep="Keep them"
                  pending={change.pending}
                  action={() =>
                    change.run(
                      () => takeOut(referee.id),
                      `${referee.name} is no longer one of your referees.`,
                    )
                  }
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {!over && left > 0 && (
        <NameOne
          key={referees.length}
          example={example}
          name={name}
          onNamed={(next) => {
            void change.run(() => Promise.resolve(next), 'We have added your referee.');
          }}
        />
      )}
    </>
  );
}
