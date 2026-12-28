// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  LongText,
  Notice,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { getLegalHold, liftLegalHold } from '../../contracts/index.ts';
import type { LegalHold } from '../../contracts/index.ts';
import { HoldHistory } from '../History.tsx';
import { useRead, useZone } from '../hooks.ts';
import { loadMembers } from '../loaders.ts';
import { ActionDialog, Reading } from '../parts.tsx';
import { viewPath } from '../paths.ts';
import { formatDate, formatMoment, holdReasonWords, holdStateWords, holdTone } from '../words.ts';
import { HoldDialog } from './HoldDialog.tsx';

const loadHold = (holdId: string) => call(getLegalHold, { params: { holdId } });

function Hold({ hold, onChange }: { hold: LegalHold; onChange: (hold: LegalHold) => void }) {
  const zone = useZone();
  const team = useRead(loadMembers);
  const members = team.state.status === 'ready' ? team.state.value : null;
  const nameOf = (id: string) => members?.find((member) => member.id === id)?.name ?? undefined;
  const by = (instant: string, id: string) => {
    const name = nameOf(id);
    return `${formatMoment(instant, zone)}${name === undefined ? '' : `, by ${name}`}`;
  };
  const [dialog, setDialog] = useState<'change' | 'lift' | null>(null);
  const close = () => {
    setDialog(null);
  };
  const person = hold.personName ?? 'Name not on record';
  const lifted = hold.liftedAt !== null && hold.liftedBy !== null;

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        breadcrumbs={[{ label: 'Legal holds', to: viewPath('holds') }, { label: person }]}
        title={person}
        eyebrow={<Tag tone={holdTone[hold.state]}>{holdStateWords[hold.state]}</Tag>}
        description={
          lifted
            ? 'This hold was lifted. It no longer stops an erasure.'
            : 'Nobody can erase this person until this hold is lifted.'
        }
        actions={
          !lifted && (
            <>
              <Button
                onClick={() => {
                  setDialog('change');
                }}
              >
                Change hold
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setDialog('lift');
                }}
              >
                Lift hold
              </Button>
            </>
          )
        }
      />
      {hold.state === 'review_due' && (
        <Notice tone="warning" title="Is this hold still needed?">
          <p>
            It was to be looked at again on {formatDate(hold.reviewOn)}. Lift it if it has done its
            job, or set a new date.
          </p>
        </Notice>
      )}
      <Panel title="Details">
        <SummaryList
          items={[
            { term: 'Reason', value: holdReasonWords[hold.reason] },
            {
              term: 'What it is about',
              value:
                hold.details === '' ? (
                  'Nothing written'
                ) : (
                  <LongText as="span" lines={6} label="what it is about">
                    {hold.details}
                  </LongText>
                ),
            },
            { term: 'Look at it again on', value: formatDate(hold.reviewOn) },
            { term: 'Placed', value: by(hold.placedAt, hold.placedBy) },
            ...(hold.liftedAt !== null && hold.liftedBy !== null
              ? [{ term: 'Lifted', value: by(hold.liftedAt, hold.liftedBy) }]
              : []),
          ]}
        />
      </Panel>
      <HoldHistory
        key={`${hold.state}-${hold.reviewOn}-${hold.reason}-${hold.details}`}
        holdId={hold.id}
      />
      <HoldDialog open={dialog === 'change'} onClose={close} onSaved={onChange} hold={hold} />
      <ActionDialog
        open={dialog === 'lift'}
        onClose={close}
        title="Lift this hold"
        description={`${person} can be erased again, if no other hold is open on them, and their old requests and form responses go when their time is up. A lifted hold stays lifted: place a new one if you need it.`}
        submit="Lift hold"
        fields={['lift']}
        action={async (_data, idempotencyKey) => {
          onChange(
            await call(liftLegalHold, {
              params: { holdId: hold.id },
              ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
            }),
          );
          close();
        }}
      >
        {() => (
          <p id="lift" tabIndex={-1} className="text-body text-muted">
            Nothing is erased by lifting it.
          </p>
        )}
      </ActionDialog>
    </div>
  );
}

export function HoldPage({ holdId }: { holdId: string }) {
  const { state, reload, set } = useRead(loadHold, holdId);
  return (
    <Reading state={state} label="Loading hold" retry={reload}>
      {(hold) => <Hold hold={hold} onChange={set} />}
    </Reading>
  );
}
