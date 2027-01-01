// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ConfirmButton,
  DataTable,
  DateField,
  FormDialog,
  Link,
  LinkButton,
  LongText,
  Nothing,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tag,
  TextField,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import {
  frequencyLabels,
  promiseKindLabels,
  promiseName,
  promiseStateLabels,
} from '../contracts/index.ts';
import type { PromiseRecord } from '../contracts/index.ts';
import {
  loadPromise,
  loadPromiseHistory,
  resumePromise,
  stopPromise,
  waivePromise,
} from './loaders.ts';
import { FundraisingScreen, linked, SupporterLink, useParam } from './parts.tsx';
import {
  askPath,
  campaignPath,
  changePromisePath,
  FUNDRAISING_PATH,
  NEW_PROMISE_PATH,
  PROMISES_PATH,
  withQuery,
} from './paths.ts';
import { SourceGifts } from './SourceGifts.tsx';
import {
  count,
  dueLabels,
  dueTones,
  formatDate,
  isOnRecord,
  money,
  personName,
  promiseTones,
  supporterWords,
} from './words.ts';

function StopDialog({
  promise,
  onClose,
  onDone,
}: {
  promise: PromiseRecord;
  onClose: () => void;
  onDone: (promise: PromiseRecord) => void;
}) {
  const today = useTenantToday();
  const [stoppedOn, setStoppedOn] = useState<string | null>(today);
  const [reason, setReason] = useState('');
  const form = useSubmit(['stoppedOn', 'reason'], async () => {
    onDone(await stopPromise(promise.id, { stoppedOn: stoppedOn ?? '', reason }));
  });
  return (
    <FormDialog
      title="Stop this promise"
      description="For someone who told you they are stopping, or whose payments stopped coming. Nothing more is waited for. It does not cancel anything at the bank."
      submit="Stop promise"
      form={form}
      onClose={onClose}
    >
      <DateField
        form={form}
        id="stoppedOn"
        label="Stopped on"
        value={stoppedOn}
        onChange={setStoppedOn}
      />
      <TextField
        form={form}
        id="reason"
        label="Why"
        hint="Leave out anything private about their life."
        value={reason}
        onChange={setReason}
      />
    </FormDialog>
  );
}

function Dates({ promise }: { promise: PromiseRecord }) {
  return (
    <Panel title="When it is due">
      <DataTable
        caption="The days it was due and the next to come"
        captionHidden
        columns={[
          { key: 'on', header: 'Due', rowHeader: true, cell: (row) => formatDate(row.dueOn) },
          {
            key: 'amount',
            header: 'Amount',
            align: 'end',
            cell: (row) => money(row.amountMinor, promise.currency),
          },
          {
            key: 'state',
            header: 'State',
            cell: (row) => <Tag tone={dueTones[row.state]}>{dueLabels[row.state]}</Tag>,
          },
        ]}
        rows={promise.dates}
        rowKey={(row) => row.dueOn}
        empty={<Nothing>Nothing is due.</Nothing>}
      />
      <p className="text-body text-muted">
        What comes in counts towards the earliest day first
        {promise.waivedMinor > 0 &&
          `, and ${money(promise.waivedMinor, promise.currency)} is no longer waited for`}
        .
      </p>
    </Panel>
  );
}

function PromiseView({ loaded }: { loaded: PromiseRecord }) {
  const [promise, setPromise] = useState(loaded);
  const [stopping, setStopping] = useState(false);
  const action = useAction();
  const canGive = useCan('fundraising.gifts.manage');
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadPromiseHistory(promise.id, query),
    [promise.id],
  );
  const { currency, next, stoppedOn } = promise;
  const title = `${promiseName(promise)}, ${supporterWords(promise.donor)}`;
  useRecordTitle(title);
  const live = stoppedOn === null;
  return (
    <>
      <PageHeader
        title={title}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            {promiseKindLabels[promise.kind]}
            <Tag tone={promiseTones[promise.state]}>{promiseStateLabels[promise.state]}</Tag>
          </span>
        }
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Regular gifts and pledges', to: PROMISES_PATH },
          { label: title },
        ]}
        actions={
          canGive &&
          (live ? (
            <>
              <Button
                onClick={() => {
                  setStopping(true);
                }}
              >
                Stop promise
              </Button>
              <LinkButton to={changePromisePath(promise.id)} variant="primary">
                Change promise
              </LinkButton>
            </>
          ) : isOnRecord(promise.donor) ? (
            <>
              <Button
                onClick={() =>
                  void action.run(
                    () => resumePromise(promise.id),
                    (resumed) => {
                      setPromise(resumed);
                      return 'Promise going again.';
                    },
                  )
                }
              >
                Start it again
              </Button>
              <LinkButton
                to={withQuery(NEW_PROMISE_PATH, { donor: promise.donor.id })}
                variant="primary"
              >
                Record a new promise
              </LinkButton>
            </>
          ) : null)
        }
      />
      {action.said}
      {stoppedOn !== null && (
        <Notice tone="info" title={`Stopped on ${formatDate(stoppedOn)}`}>
          {promise.stopReason === '' ? 'No reason is recorded.' : promise.stopReason}
        </Notice>
      )}
      {promise.missedMinor > 0 && (
        <Notice tone="warning" title={`${money(promise.missedMinor, currency)} has not come in`}>
          <div className="flex flex-col items-start gap-3">
            <p>Check your bank first, then ask the donor.</p>
            {canGive && (
              <ConfirmButton
                label="Stop waiting for it"
                title="Stop waiting for this money?"
                detail={`The ${money(promise.missedMinor, currency)} missed so far will no longer be counted as owed. What is due next stays due.`}
                submit="Stop waiting"
                tone="primary"
                variant="secondary"
                action={() => waivePromise(promise.id)}
                onDone={(waived) => {
                  setPromise(waived);
                  action.say('No longer waiting for what was missed.');
                }}
              />
            )}
          </div>
        </Notice>
      )}
      <Stats
        label="Where this promise stands"
        items={[
          {
            label: 'In so far',
            value: money(promise.receivedMinor, currency),
            detail: count(promise.gifts, 'gift'),
          },
          { label: 'Missed', value: money(promise.missedMinor, currency) },
          {
            label: 'Next due',
            value: next === null ? 'Nothing' : formatDate(next.dueOn),
            detail: next === null ? undefined : money(next.amountMinor, currency),
          },
        ]}
      />
      <Dates promise={promise} />
      <SourceGifts
        from="promise"
        id={promise.id}
        what="this promise"
        record={{ promise: promise.id }}
      />
      <Panel title="About this promise">
        <SummaryList
          items={[
            { term: 'From', value: <SupporterLink supporter={promise.donor} /> },
            ...(promise.frequency === null
              ? []
              : [{ term: 'How often', value: frequencyLabels[promise.frequency] }]),
            { term: 'Paid by', value: promise.method.label },
            {
              term: promise.kind === 'regular' ? 'First payment' : 'Promised on',
              value: formatDate(promise.startsOn),
            },
            ...(promise.endsOn === null
              ? []
              : [{ term: 'Last day', value: formatDate(promise.endsOn) }]),
            { term: 'Campaign', value: linked(promise.campaign, campaignPath, 'None') },
            ...(promise.fund === null ? [] : [{ term: 'Fund', value: promise.fund.name }]),
            ...(promise.ask === null
              ? []
              : [{ term: 'Came from', value: linked(promise.ask, askPath, 'None') }]),
            ...(promise.note === ''
              ? []
              : [{ term: 'Note', value: <LongText label="the note">{promise.note}</LongText> }]),
            { term: 'Recorded by', value: personName(promise.recordedBy) },
          ]}
        />
        {canGive && live && promise.kind === 'regular' && (
          <p className="text-body text-muted">
            Changing what they give each time? Stop this one and{' '}
            <Link to={withQuery(NEW_PROMISE_PATH, { donor: promise.donor.id })}>
              record a new one
            </Link>
            , so what they gave before still adds up.
          </p>
        )}
      </Panel>
      <RecordHistory load={loadHistory} what="this promise" currency={promise.currency} />
      {stopping && (
        <StopDialog
          promise={promise}
          onClose={() => {
            setStopping(false);
          }}
          onDone={(stopped) => {
            setStopping(false);
            setPromise(stopped);
            action.say('Promise stopped.');
          }}
        />
      )}
    </>
  );
}

/** One regular gift or pledge: what was promised, what came in, and what is missing. */
export default function PromisePage() {
  const promiseId = useParam('promiseId');
  const { state, retry } = useLoad(loadPromise, promiseId);
  return (
    <FundraisingScreen title="Regular gift or pledge">
      <WhenLoaded state={state} label="Loading this promise" retry={retry}>
        {(promise) => <PromiseView key={promise.id} loaded={promise} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
