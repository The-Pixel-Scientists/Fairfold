// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether the funder's warehouse gets names, contact details and addresses
// (#368). Off until somebody turns it on, after reading what it does, ticking
// a box and confirming it is them. The panel keeps who chose what, and when.

import {
  chooseWarehousePersonalData,
  getWarehousePersonalData,
  personalDataMessages,
  personalTableLabel,
  personalTableNames,
  personalTables,
  type WarehousePersonalData,
} from '@pixel-scientists/domain/warehouse';
import {
  asProblem,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  Notice,
  Panel,
  Tag,
  WhenLoaded,
  useLoad,
  type Column,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { formatWhen } from '../audit-log/words.ts';
import { useStepUp } from '../team/useStepUp.tsx';

const load = () => callApi(getWarehousePersonalData, {});

type Choice = WarehousePersonalData['choices'][number];

const choiceWords = (choice: Choice) => (choice.allowed ? 'Turned on' : 'Turned off');
const chooser = (choice: Choice) => choice.by ?? 'A member of your team';

const columns: readonly Column<Choice>[] = [
  { key: 'when', header: 'When', rowHeader: true, cell: (choice) => formatWhen(choice.at) },
  { key: 'choice', header: 'Choice', cell: choiceWords },
  { key: 'by', header: 'Who', cell: chooser },
];

/** What somebody has to know before they say yes. */
const warnings = [
  'Anybody who can read your warehouse will see the names, email addresses, phone numbers and addresses of applicants, grantees and contacts. Fairfold cannot control or record who looks.',
  'Choices about being contacted are not sent, so do not use the warehouse to make mailing lists.',
  'When somebody is erased here, the next run takes them out of the tables a feed sends. Copies, backups, downloaded snapshots and archived feeds are yours to clear.',
  'Tell people about it in your privacy notice, and add it to your records of processing, before you turn it on.',
] as const;

function PersonalData({ initial }: { initial: WarehousePersonalData }) {
  const stepUp = useStepUp();
  const [data, setData] = useState(initial);
  const [asking, setAsking] = useState<'on' | 'off' | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [unticked, setUnticked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [latest] = data.choices;

  function ask(which: 'on' | 'off') {
    setSaid(null);
    setUnderstood(false);
    setUnticked(false);
    setAsking(which);
  }

  async function choose(allowed: boolean) {
    if (busy) return;
    if (allowed && !understood) {
      setUnticked(true);
      return;
    }
    setAsking(null);
    setBusy(true);
    try {
      const saved = await stepUp.run(() =>
        callApi(
          chooseWarehousePersonalData,
          { body: allowed ? { allowed, understood: true } : { allowed } },
          data.updatedAt === undefined ? {} : { openedAt: data.updatedAt },
        ),
      );
      if (saved === null) return;
      setData(saved);
      setSaid({
        tone: 'success',
        text: allowed
          ? 'Personal data is on. Any feed you have will send it in the next few minutes.'
          : 'Personal data is off. Each feed will empty those tables on its next run, in the next few minutes.',
      });
    } catch (error) {
      setSaid({
        tone: 'danger',
        text: asProblem(error)?.detail ?? 'Something went wrong. Try again.',
      });
      // Somebody else has made this choice already: show it, and who did.
      if (asProblem(error)?.status === 409) await load().then(setData, () => undefined);
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    setAsking(null);
  };
  return (
    <Panel
      title="Personal data in your warehouse"
      actions={
        <Button
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) ask(data.allowed ? 'off' : 'on');
          }}
        >
          {data.allowed ? 'Turn off personal data' : 'Turn on personal data'}
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <Tag tone={data.allowed ? 'warning' : 'neutral'}>{data.allowed ? 'On' : 'Off'}</Tag>
        <p className="text-body text-ink">
          {latest === undefined
            ? 'Nobody has turned this on.'
            : `${choiceWords(latest)} by ${chooser(latest)}, ${formatWhen(latest.at)}.`}
        </p>
      </div>
      <p className="max-w-prose text-body text-ink">
        {data.allowed
          ? 'Your feeds and the snapshot hold these tables as well as the rest:'
          : 'Your feeds and the snapshot leave out names, contact details and addresses. Turned on, they would also hold:'}
      </p>
      <ul className="flex max-w-prose list-disc flex-col gap-1 ps-5 text-body text-ink">
        {personalTableNames.map((table) => (
          <li key={table}>
            <span className="font-mono text-sm">{personalTableLabel(table)}</span>:{' '}
            {personalTables[table].rows}
          </li>
        ))}
      </ul>
      <p className="max-w-prose text-body text-muted">
        Equality monitoring answers and other special category data are never sent, whatever you
        choose here.
      </p>
      <div role="status">
        {said?.tone === 'success' && <Notice tone="success" title={said.text} />}
      </div>
      {said?.tone === 'danger' && (
        <div role="alert">
          <Notice tone="danger" title="That did not work">
            {said.text}
          </Notice>
        </div>
      )}
      {data.choices.length > 0 && (
        <DataTable
          caption="Who chose, newest first"
          columns={columns}
          rows={data.choices}
          rowKey={(choice) => choice.id}
        />
      )}
      <Dialog
        open={asking === 'on'}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title="Send personal data to your warehouse?"
        description="Read these before you turn it on. Your name and the time are kept with the choice."
        actions={
          <>
            <Button variant="danger" onClick={() => void choose(true)}>
              Turn on personal data
            </Button>
            <Button data-autofocus onClick={close}>
              Leave it off
            </Button>
          </>
        }
      >
        <ul className="flex list-disc flex-col gap-2 ps-5 text-body text-ink">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
        <Checkbox
          label="I have read this, and my organisation has a lawful reason to do it"
          checked={understood}
          onCheckedChange={(ticked) => {
            setUnderstood(ticked);
            setUnticked(false);
          }}
        />
        <div role="alert">
          {unticked && <Notice tone="danger" title={personalDataMessages.understood} />}
        </div>
      </Dialog>
      <Dialog
        open={asking === 'off'}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title="Stop sending personal data?"
        description="Every feed you have, paused ones too, runs once to empty those tables. Snapshots already downloaded, copies made inside your warehouse and what an archived feed sent are yours to clear."
        actions={
          <>
            <Button variant="danger" onClick={() => void choose(false)}>
              Turn off personal data
            </Button>
            <Button data-autofocus onClick={close}>
              Keep sending it
            </Button>
          </>
        }
      />
      {stepUp.dialog}
    </Panel>
  );
}

/** The choice to send personal data to the funder's own warehouse, for those who set its feeds up. */
export function PersonalDataSection() {
  const { state, retry } = useLoad(load);
  return (
    <WhenLoaded state={state} label="Loading the personal data choice" retry={retry}>
      {(initial) => <PersonalData initial={initial} />}
    </WhenLoaded>
  );
}
