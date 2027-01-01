// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What staff have done about one response: how far they have got, who has
// it, and the notes they leave each other. The person who answered never
// sees any of it, unless they ask for the data held about them.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  FormField,
  LongText,
  Panel,
  Select,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useTenantTimeZone,
  useWording,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { orReadAgain } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { SyntheticEvent } from 'react';

import {
  addResponseNote,
  followUpResponse,
  followUpStates,
  getResponseTotals,
  listResponseNotes,
} from '../../contracts/index.ts';
import type {
  FollowUpState,
  FormResponse,
  ResponseNote,
  ResponseNotes,
} from '../../contracts/index.ts';
import { formatMoment } from '../format.ts';
import { followUpKeys, followUpTones, nameOf } from '../words.ts';
import { Place, type Changes } from './Place.tsx';

const UNEXPECTED = 'Something went wrong. Try again.';
const wordsOf = (error: unknown) => {
  const found = asProblem(error);
  return found?.errors[0]?.message ?? found?.detail ?? UNEXPECTED;
};

type Member = ResponseNotes['assignable'][number];
type Followed = Pick<FormResponse, 'id' | 'followUp' | 'assignedTo' | 'followedUpAt' | 'updatedAt'>;

const NOBODY = '';

function Progress({
  response,
  assignable,
  onChanged,
  readAgain,
}: { response: Followed; assignable: readonly Member[] } & Changes) {
  const word = useWording();
  const zone = useTenantTimeZone();
  const canManage = useCan('forms.responses.manage');
  const [followUp, setFollowUp] = useState<FollowUpState>(response.followUp);
  const [assignedTo, setAssignedTo] = useState(response.assignedTo?.membershipId ?? NOBODY);
  const [problem, setProblem] = useState('');
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);

  // Whoever has it stays in the list even once they can no longer read responses.
  const holder = response.assignedTo;
  const members =
    holder === null || assignable.some(({ membershipId }) => membershipId === holder.membershipId)
      ? assignable
      : [holder, ...assignable];

  async function save(event: SyntheticEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem('');
    setSaid('');
    try {
      const change = {
        params: { responseId: response.id },
        body: { followUp, assignedTo: assignedTo === NOBODY ? null : assignedTo },
      };
      onChanged(
        await orReadAgain(
          call(followUpResponse, change, { openedAt: response.updatedAt }),
          readAgain,
        ),
      );
      setSaid('Saved.');
    } catch (error) {
      setProblem(wordsOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Follow-up">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink">
        <Tag tone={followUpTones[response.followUp]}>{word(followUpKeys[response.followUp])}</Tag>
        <span>{holder === null ? 'Nobody has it yet' : `With ${nameOf(holder.name)}`}</span>
        {response.followedUpAt !== null && (
          <span className="text-muted">Changed {formatMoment(response.followedUpAt, zone)}</span>
        )}
      </div>
      {canManage && (
        <form
          noValidate
          onSubmit={(event) => void save(event)}
          className="flex flex-wrap items-end gap-x-4 gap-y-3"
        >
          <FormField label="How far it has got" error={problem === '' ? undefined : problem}>
            <Select
              value={followUp}
              onChange={(event) => {
                setFollowUp(event.target.value as FollowUpState);
              }}
            >
              {followUpStates.map((state) => (
                <option key={state} value={state}>
                  {word(followUpKeys[state])}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Who has it">
            <Select
              value={assignedTo}
              onChange={(event) => {
                setAssignedTo(event.target.value);
              }}
            >
              <option value={NOBODY}>Nobody</option>
              {members.map(({ membershipId, name }) => (
                <option key={membershipId} value={membershipId}>
                  {nameOf(name)}
                </option>
              ))}
            </Select>
          </FormField>
          <Button type="submit" variant="primary" aria-disabled={busy || undefined}>
            Save follow-up
          </Button>
          <p role="status" className="py-2 text-body text-muted">
            {said}
          </p>
        </form>
      )}
    </Panel>
  );
}

function Notes({ responseId, initial }: { responseId: string; initial: readonly ResponseNote[] }) {
  const zone = useTenantTimeZone();
  const canManage = useCan('forms.responses.manage');
  const [notes, setNotes] = useState(initial);
  const [body, setBody] = useState('');
  const [problem, setProblem] = useState('');
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);

  async function add(event: SyntheticEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem('');
    setSaid('');
    try {
      const note = await call(addResponseNote, { params: { responseId }, body: { body } });
      setNotes((before) => [...before, note]);
      setBody('');
      setSaid('Note added.');
    } catch (error) {
      setProblem(wordsOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Notes">
      {notes.length === 0 ? (
        <p className="text-body text-muted">No notes yet.</p>
      ) : (
        <ol aria-label="Notes, oldest first" className="flex flex-col gap-4">
          {notes.map((note) => (
            <li key={note.id} className="flex flex-col gap-1">
              <p className="text-sm text-muted">
                {nameOf(note.author.name)}, {formatMoment(note.createdAt, zone)}
              </p>
              <LongText lines={6} label="the note" className="text-body text-ink">
                {note.body}
              </LongText>
            </li>
          ))}
        </ol>
      )}
      {canManage && (
        <form noValidate onSubmit={(event) => void add(event)} className="flex flex-col gap-3">
          <FormField
            label="Add a note"
            hint="Staff only, though someone who asks for the data held about them gets it. It is kept as long as the response, and cannot be changed."
            error={problem === '' ? undefined : problem}
          >
            <Textarea
              rows={3}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
              }}
            />
          </FormField>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" aria-disabled={busy || undefined}>
              Add note
            </Button>
            <p role="status" className="text-body text-muted">
              {said}
            </p>
          </div>
        </form>
      )}
    </Panel>
  );
}

async function load(key: string) {
  const { formId, responseId } = JSON.parse(key) as { formId: string; responseId: string };
  const [totals, notes] = await Promise.all([
    call(getResponseTotals, { params: { formId }, query: {} }),
    call(listResponseNotes, { params: { responseId } }),
  ]);
  return {
    followedUp: totals.followUp !== null,
    limit: totals.responseLimit,
    places: totals.places,
    ...notes,
  };
}

export function FollowUp({ response, ...changes }: { response: FormResponse } & Changes) {
  const { state, retry } = useLoad(
    load,
    JSON.stringify({ formId: response.formId, responseId: response.id }),
  );
  return (
    <WhenLoaded state={state} label="Loading the follow-up and notes" retry={retry}>
      {({ followedUp, limit, places, notes, assignable }) => (
        <div className="flex max-w-3xl flex-col gap-4">
          {limit !== null && places !== null && (
            <Place response={response} limit={limit} places={places} {...changes} />
          )}
          {followedUp && <Progress response={response} assignable={assignable} {...changes} />}
          <Notes responseId={response.id} initial={notes} />
        </div>
      )}
    </WhenLoaded>
  );
}
