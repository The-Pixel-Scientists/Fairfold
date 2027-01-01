// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What people can agree to be contacted about (migration 0362): the funder's
// own consent purposes. People see each one's description on their contact
// preferences in the portal, and a mailing goes only to those who agreed to
// its purpose. A purpose, once saved, stays: consent, mailings and the
// unsubscribe links in sent emails name it, so one no longer used is
// archived. An archived purpose is not offered to people or to new mailings,
// and anyone who agreed to it can still say no.

import { call } from '@pixel-scientists/domain/api';
import {
  getConsentPurposes,
  updateConsentPurposes,
} from '@pixel-scientists/domain/platform/settings';
import {
  MAX_CONSENT_PURPOSES,
  messages,
  type ConsentPurposeDefinition,
  type ConsentPurposesSetting,
} from '@pixel-scientists/domain/platform';
import { Button, Checkbox, FormField, Input, asProblem } from '@pixel-scientists/ui';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';

/** "Events and workshops" becomes `events_and_workshops`, unique among `taken`. */
export function keyFor(label: string, taken: readonly string[]): string {
  const base =
    label
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^[^a-z]+|_+$/g, '')
      .slice(0, 36) || 'purpose';
  const start = base.length < 2 ? `${base}_purpose` : base;
  let key = start;
  for (let n = 2; taken.includes(key); n += 1) key = `${start}_${String(n)}`;
  return key;
}

interface Row extends ConsentPurposeDefinition {
  /** Not saved yet, so it can still be taken away. */
  readonly fresh: boolean;
}

function Purpose({
  row,
  place,
  onChange,
  onRemove,
}: {
  row: Row;
  /** Its place in the list, from 1, which names it until it has a name. */
  place: number;
  onChange: (change: Partial<ConsentPurposeDefinition>) => void;
  onRemove: () => void;
}) {
  const prefix = `purpose-${row.key}`;
  return (
    <li>
      <section
        aria-label={row.label.trim() === '' ? `Purpose ${String(place)}` : row.label}
        className="flex flex-col gap-3 py-4"
      >
        <FormField id={`${prefix}-label`} label="Name" hint="What staff see when they choose it.">
          <Input
            value={row.label}
            maxLength={80}
            onChange={(event) => {
              onChange({ label: event.currentTarget.value });
            }}
          />
        </FormField>
        <FormField
          id={`${prefix}-description`}
          label="What people hear about"
          hint="People read this on their contact preferences, followed by the channel: for example, News about future funding rounds, by email."
        >
          <Input
            value={row.description}
            maxLength={200}
            onChange={(event) => {
              onChange({ description: event.currentTarget.value });
            }}
          />
        </FormField>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {row.fresh ? (
            <Button onClick={onRemove}>Take away {row.label || 'this purpose'}</Button>
          ) : (
            <Checkbox
              label={`Archive: stop offering ${row.label || 'this purpose'}`}
              checked={row.archived}
              onCheckedChange={(archived) => {
                onChange({ archived });
              }}
            />
          )}
          {!row.fresh && <span className="text-body text-muted">Key: {row.key}</span>}
        </div>
      </section>
    </li>
  );
}

const load = () => call(getConsentPurposes, {});

type Saved = Awaited<ReturnType<typeof load>>;

const savePurposes = keepingOthers<Saved, ConsentPurposesSetting>({
  load,
  input: ({ purposes }) => ({ purposes }),
  send: (body, options) => call(updateConsentPurposes, { body }, options),
});

function Purposes({ initial }: { initial: Saved }) {
  const [saved, setSaved] = useState(initial);
  const [rows, setRows] = useState<readonly Row[]>(() =>
    initial.purposes.map((purpose) => ({ ...purpose, fresh: false })),
  );
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState('');

  const change = (key: string, update: Partial<ConsentPurposeDefinition>) => {
    setDone('');
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...update } : row)));
  };

  function add() {
    setDone('');
    setRows((current) => [
      ...current,
      {
        key: keyFor(
          'New purpose',
          current.map(({ key }) => key),
        ),
        label: '',
        description: '',
        archived: false,
        fresh: true,
      },
    ]);
  }

  async function save() {
    if (pending) return;
    setPending(true);
    setProblem(null);
    setDone('');
    try {
      const taken = rows.filter(({ fresh }) => !fresh).map(({ key }) => key);
      const purposes = rows.map(({ fresh, ...purpose }) => {
        if (!fresh) return purpose;
        const key = keyFor(purpose.label, taken);
        taken.push(key);
        return { ...purpose, key };
      });
      const answer = await savePurposes(saved, { purposes });
      setSaved(answer);
      setRows(answer.purposes.map((purpose) => ({ ...purpose, fresh: false })));
      setDone('Saved.');
    } catch (error) {
      const found = asProblem(error);
      setProblem(found?.errors[0]?.message ?? found?.detail ?? messages.serviceFailed);
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsCard title="What people can agree to hear about">
      <p className="text-body text-muted">
        People choose yes or no to each of these on their contact preferences, for each way you
        might contact them. A mailing is about one of them, and goes only to the people who said
        yes. Once saved, a purpose stays on record: archive one you stop using, and anyone who
        agreed to it can still turn it off.
      </p>
      <ul role="list" className="flex flex-col divide-y divide-divider">
        {rows.map((row, index) => (
          <Purpose
            key={row.key}
            row={row}
            place={index + 1}
            onChange={(update) => {
              change(row.key, update);
            }}
            onRemove={() => {
              setRows((current) => current.filter(({ key }) => key !== row.key));
            }}
          />
        ))}
      </ul>
      {rows.length < MAX_CONSENT_PURPOSES && (
        <div>
          <Button onClick={add}>Add a purpose</Button>
        </div>
      )}
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          aria-disabled={pending || undefined}
          onClick={() => {
            void save();
          }}
        >
          Save purposes
        </Button>
        <p role="status" className="text-body font-medium text-success">
          {done}
        </p>
      </div>
    </SettingsCard>
  );
}

/** The funder's consent purposes. */
export default function PurposesPage() {
  const purposes = useLoad(load);
  return (
    <SettingsFrame title="Contact purposes">
      <WhenLoaded state={purposes.state} label="Loading contact purposes" retry={purposes.retry}>
        {(value) => <Purposes initial={value} />}
      </WhenLoaded>
    </SettingsFrame>
  );
}
