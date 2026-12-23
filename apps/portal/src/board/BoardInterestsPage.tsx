// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a trustee has declared about themselves (#394): add one, end one, and
// say once in a while that the list is right.

import {
  confirmTrusteeInterests,
  declareTrusteeInterest,
  endTrusteeInterest,
  getTrusteeInterests,
  suggestedInterestNatures,
} from '@pixel-scientists/governance/contracts';
import type { OwnInterests } from '@pixel-scientists/governance/contracts';
import {
  Button,
  Dialog,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  Tag,
  Textarea,
  useLeaveGuard,
  useSubmit,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { boardCrumb, BoardScreen, card, dayOf } from './parts.tsx';
import { BOARD_PATH } from './paths.ts';

type Interest = OwnInterests['interests'][number];

const read = () => callApi(getTrusteeInterests, {});

function Declare({ onSaved }: { onSaved: (next: OwnInterests) => void }) {
  const [nature, setNature] = useState('');
  const [summary, setSummary] = useState('');
  useLeaveGuard(nature !== '' || summary !== '');
  const form = useSubmit(['nature', 'summary'], async () => {
    const next = await callApi(declareTrusteeInterest, { body: { nature, summary } });
    setNature('');
    setSummary('');
    onSaved(next);
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="nature"
        label="Kind of interest"
        hint="Choose a suggestion or use your own word."
        error={form.errorFor('nature')}
      >
        <Input
          list="nature-suggestions"
          value={nature}
          onChange={(event) => {
            setNature(event.currentTarget.value);
          }}
        />
      </FormField>
      <datalist id="nature-suggestions">
        {suggestedInterestNatures.map((suggestion) => (
          <option key={suggestion} value={suggestion} />
        ))}
      </datalist>
      <FormField
        id="summary"
        label="What the interest is"
        hint="Name the organisation and what you, or the person close to you, do there."
        error={form.errorFor('summary')}
      >
        <Textarea
          rows={4}
          value={summary}
          onChange={(event) => {
            setSummary(event.currentTarget.value);
          }}
        />
      </FormField>
      <div>
        <Button
          type="submit"
          className="w-full sm:w-auto"
          aria-disabled={form.pending || undefined}
        >
          Declare this interest
        </Button>
      </div>
    </form>
  );
}

function EndDialog({
  interest,
  onClose,
  onSaved,
}: {
  interest: Interest;
  onClose: () => void;
  onSaved: (next: OwnInterests) => void;
}) {
  const form = useSubmit([], async () => {
    onSaved(await callApi(endTrusteeInterest, { params: { interestId: interest.id } }));
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="End this interest?"
      description="It stays on the register, with today as the day it ended."
      actions={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button
            type="submit"
            form="end-interest"
            variant="primary"
            aria-disabled={form.pending || undefined}
          >
            End it
          </Button>
        </>
      }
    >
      <form id="end-interest" noValidate onSubmit={form.onSubmit}>
        {form.errors[0] !== undefined && (
          <p role="alert" className="text-body font-medium text-danger">
            {form.errors[0].message}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function Interests({ initial }: { initial: OwnInterests }) {
  const [held, setHeld] = useState(initial);
  const [ending, setEnding] = useState<Interest | null>(null);
  const [said, setSaid] = useState({ words: '', count: 0 });
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (said.count > 0) status.current?.focus();
  }, [said.count]);
  const saved = (next: OwnInterests, words: string) => {
    setHeld(next);
    setEnding(null);
    setSaid(({ count }) => ({ words, count: count + 1 }));
  };
  const confirm = useSubmit([], async () => {
    saved(await callApi(confirmTrusteeInterests, {}), 'Thank you. Your interests are confirmed.');
  });
  const due = held.dueOn === null || held.dueOn <= held.today;
  const current = held.interests.filter((row) => row.endedOn === null);
  const ended = held.interests.filter((row) => row.endedOn !== null);
  const one = (row: Interest) => (
    <li key={row.id} className={card}>
      <h3 className="text-body font-semibold text-ink">
        {row.nature}
        {row.organisationName !== null && `: ${row.organisationName}`}
      </h3>
      <p className="max-w-prose whitespace-pre-line text-body text-ink">{row.summary}</p>
      <p className="flex flex-wrap items-center gap-2 text-body text-muted">
        <span>Declared {dayOf(row.declaredOn)}</span>
        {row.endedOn !== null && <Tag tone="neutral">Ended {dayOf(row.endedOn)}</Tag>}
      </p>
      {row.endedOn === null && (
        <div>
          <Button
            onClick={() => {
              setEnding(row);
            }}
          >
            This no longer holds<span className="sr-only"> ({row.nature})</span>
          </Button>
        </div>
      )}
    </li>
  );
  return (
    <>
      <p
        ref={status}
        tabIndex={-1}
        role="status"
        className="text-body font-medium text-success outline-none empty:hidden"
      >
        {said.words}
      </p>
      <Block title="What you have declared">
        {current.length === 0 ? (
          <p className="text-body text-ink">You have nothing declared.</p>
        ) : (
          <ul role="list" className="flex flex-col gap-4">
            {current.map(one)}
          </ul>
        )}
        <form noValidate onSubmit={confirm.onSubmit} className="flex flex-col gap-3">
          <Notice
            tone={due ? 'warning' : 'success'}
            title={
              due
                ? 'Is this right?'
                : `You confirmed this on ${dayOf(held.confirmedOn ?? held.today)}`
            }
            action={
              <Button
                type="submit"
                variant={due ? 'primary' : 'secondary'}
                aria-disabled={confirm.pending || undefined}
              >
                {current.length === 0 ? 'Confirm I have none' : 'Confirm these are right'}
              </Button>
            }
          >
            {due
              ? 'Add anything missing below first, then confirm.'
              : `We will ask you again on ${dayOf(held.dueOn ?? held.today)}.`}
          </Notice>
          {confirm.errors[0] !== undefined && (
            <p role="alert" className="text-body font-medium text-danger">
              {confirm.errors[0].message}
            </p>
          )}
        </form>
      </Block>
      <Block title="Declare another">
        <Declare
          onSaved={(next) => {
            saved(next, 'Your interest is on the register.');
          }}
        />
      </Block>
      {ended.length > 0 && (
        <Block title="No longer hold">
          <ul role="list" className="flex flex-col gap-4">
            {ended.map(one)}
          </ul>
        </Block>
      )}
      {ending !== null && (
        <EndDialog
          interest={ending}
          onClose={() => {
            setEnding(null);
          }}
          onSaved={(next) => {
            saved(next, 'That interest has ended.');
          }}
        />
      )}
    </>
  );
}

export default function BoardInterestsPage() {
  const { read: state, retry } = useRead(read);
  return (
    <BoardScreen>
      <ReadPage
        title="Your interests"
        breadcrumbs={[boardCrumb, { label: 'Your interests' }]}
        intro={
          <p>
            Declare any job, trusteeship, relationship or money that a fair-minded person might
            think could sway you. If you are not sure, declare it.
          </p>
        }
        read={state}
        retry={retry}
        missing={{
          text: 'You do not sit on any of our groups at the moment.',
          to: BOARD_PATH,
          link: 'Go to your board page',
        }}
      >
        {(interests) => <Interests initial={interests} />}
      </ReadPage>
    </BoardScreen>
  );
}
