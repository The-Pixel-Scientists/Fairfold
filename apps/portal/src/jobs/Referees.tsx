// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people a candidate names to give them a reference, where the job asks
// for some. Naming someone emails nobody. Once we have written to one they
// stay as they are, since what they were told would no longer be true.

import { nameMyReferee, removeMyReferee } from '@pixel-scientists/people/contracts';
import type { MyApplication } from '@pixel-scientists/people/contracts';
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

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { AskFirst, naming } from '../own/parts.tsx';
import type { Change } from '../own/parts.tsx';

const nothing = { name: '', email: '', capacity: '', askFirst: false };

const fieldOf = (field: string): string =>
  field.startsWith('body.') ? `referee-${field.slice('body.'.length)}` : field;

function NameOne({ id, onNamed }: { id: string; onNamed: (application: MyApplication) => void }) {
  const [draft, setDraft] = useState(nothing);
  const form = useSubmit(
    ['referee-name', 'referee-email', 'referee-capacity'],
    naming(fieldOf, async () => {
      onNamed(await callApi(nameMyReferee, { params: { candidateId: id }, body: draft }));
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
        hint="Such as your manager at your last job."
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

export function Referees({
  application,
  change,
}: {
  application: MyApplication;
  change: Change<MyApplication>;
}) {
  const { id, referees, refereesWanted: wanted } = application;
  const over = application.ended && application.kind !== 'hired';
  const left = wanted - referees.length;
  if (referees.length === 0 && (over || wanted === 0)) return null;
  const waiting = application.toDo.includes('referees');
  return (
    <Block
      title="Your referees"
      {...(waiting
        ? {
            className:
              'flex flex-col gap-4 rounded-lg border border-divider bg-info-soft p-5 sm:p-6',
          }
        : {})}
    >
      {!over && left > 0 && (
        <p className="max-w-prose text-body text-ink">
          {`Name ${wanted === 1 ? 'someone' : `${String(wanted)} people`} who can give you a reference${referees.length === 0 ? '' : `. You have ${String(left)} left to name`}. Check with them first. Adding them here does not email them, and we delete their details when we delete your application.`}
        </p>
      )}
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
                {referee.asked && <Tag tone="info">We have asked them</Tag>}
              </div>
              {!referee.asked && !over && (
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
                      () =>
                        callApi(removeMyReferee, {
                          params: { candidateId: id, refereeId: referee.id },
                        }),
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
          id={id}
          onNamed={(next) => {
            void change.run(() => Promise.resolve(next), 'We have added your referee.');
          }}
        />
      )}
    </Block>
  );
}
