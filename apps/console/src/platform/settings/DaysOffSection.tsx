// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's days off: bank holidays and any other day it is closed. A
// deadline counted in working days, such as a data protection request's,
// moves past them as it moves past a weekend. Each change saves the whole
// list at once, so there is no separate Save button to forget.

import { getDaysOff, updateDaysOff } from '@pixel-scientists/domain/platform';
import { asProblem, Button, DataTable, DateInput } from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { SettingsCard, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';

const UNEXPECTED = 'The days off were not saved. Try again.';

/** A date as people read it: Friday 25 December 2026. */
export const dayWords = (date: string): string => {
  const at = new Date(`${date}T00:00:00Z`);
  const words = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(at);
  return `${words({ weekday: 'long' })} ${words({ day: 'numeric', month: 'long', year: 'numeric' })}`;
};

const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

const loadDaysOff = () => callApi(getDaysOff, {});

function DaysOffForm({ initial, today }: { initial: readonly string[]; today: string }) {
  const [dates, setDates] = useState(initial);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);

  async function save(next: readonly string[], done: string) {
    if (saving) return;
    setSaving(true);
    setError(null);
    setStatus('');
    try {
      const saved = await callApi(updateDaysOff, { body: { dates: [...next] } });
      setDates(saved.dates);
      setStatus(done);
      return true;
    } catch (problem) {
      setError(asProblem(problem)?.detail ?? UNEXPECTED);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function add() {
    if (adding === null || !/^\d{4}-\d{2}-\d{2}$/.test(adding)) {
      setError('Enter the day off as a real date, such as 25 12 2027.');
      return;
    }
    if (dates.includes(adding)) {
      setError(`${dayWords(adding)} is already a day off.`);
      return;
    }
    if (await save([...dates, adding], `${dayWords(adding)} added.`)) setAdding(null);
  }

  const coming = dates.filter((date) => date >= today);
  const past = dates.filter((date) => date < today);

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-prose text-body text-muted">
        Bank holidays and any other day you are closed. A deadline counted in working days, such as
        a data protection request’s, moves past them as it moves past a weekend. Add them a year or
        two ahead.
      </p>
      <DataTable
        caption="Days off still to come"
        captionHidden
        rows={coming}
        rowKey={(date) => date}
        columns={[
          { key: 'date', header: 'Day off', rowHeader: true, cell: (date) => dayWords(date) },
          {
            key: 'note',
            header: 'Note',
            cell: (date) => (isWeekend(date) ? 'A weekend: deadlines skip it anyway' : ''),
          },
          {
            key: 'remove',
            header: 'Actions',
            cell: (date) => (
              <Button
                aria-label={`Remove ${dayWords(date)}`}
                aria-disabled={saving || undefined}
                onClick={() => {
                  void save(
                    dates.filter((kept) => kept !== date),
                    `${dayWords(date)} removed.`,
                  );
                }}
              >
                Remove
              </Button>
            ),
          },
        ]}
        empty={<p className="text-body text-muted">No days off to come.</p>}
      />
      {past.length > 0 && (
        <p className="text-body text-muted">
          {past.length === 1
            ? '1 day off has passed. It stays, so deadlines counted across it do not move.'
            : `${String(past.length)} days off have passed. They stay, so deadlines counted across them do not move.`}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <DateInput
          legend="Add a day off"
          id="dayOff"
          value={adding ?? ''}
          error={error ?? undefined}
          onChange={(answer) => {
            setError(null);
            setStatus('');
            setAdding(answer);
          }}
        />
        <Button
          variant="primary"
          aria-disabled={saving || undefined}
          onClick={() => {
            void add();
          }}
        >
          Add day off
        </Button>
      </div>
      <p role="status" className="text-body font-medium text-success">
        {status}
      </p>
    </div>
  );
}

/** Today in the browser's own calendar, which is close enough to sort days off by. */
const todayHere = () => {
  const now = new Date();
  return `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export function DaysOffSection() {
  const { state, retry } = useLoad(loadDaysOff);
  return (
    <SettingsCard title="Days off">
      <WhenLoaded state={state} label="Loading days off" retry={retry}>
        {({ dates }) => <DaysOffForm initial={dates} today={todayHere()} />}
      </WhenLoaded>
    </SettingsCard>
  );
}
