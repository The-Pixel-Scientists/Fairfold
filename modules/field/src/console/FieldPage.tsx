// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's first page in the console: clashes to settle, what can be
// taken out, the member's own phones, and 12 months of what was sent.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  Button,
  buttonClassName,
  ChartPanel,
  DataTable,
  EmptyState,
  MonthColumns,
  Notice,
  PageHeader,
  Panel,
  Stats,
  useCan,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { getFieldOverview, listMyPhones, stopMyPhone } from '../contracts/index.ts';
import type { Device, FieldOverview, WorkItem } from '../contracts/index.ts';
import { FieldSections, LinkButton } from './Page.tsx';
import { PHONE_PATH, SENDS_PATH } from './paths.ts';
import { StopPhone } from './StopPhone.tsx';
import { counted, formatDay, formatMinutes, formatMoment, formatMonth } from './words.ts';

async function loadLanding() {
  const [overview, { devices }] = await Promise.all([
    call(getFieldOverview, {}),
    call(listMyPhones, {}),
  ]);
  return { overview, devices };
}

const phonePage = () => `/${window.location.pathname.split('/')[1] ?? ''}${PHONE_PATH}`;

/** A whole page load, not a step within the console, so the phone page starts on its own. */
function OpenPhonePage({ variant }: { variant: 'primary' | 'secondary' }) {
  return (
    <a href={phonePage()} className={buttonClassName(variant)}>
      Open Field App on this device
    </a>
  );
}

const workColumns: readonly Column<WorkItem>[] = [
  { key: 'title', header: 'Record', rowHeader: true, cell: (item) => item.title },
  { key: 'kind', header: 'Kind', cell: (item) => item.kindLabel },
  {
    key: 'on',
    header: 'Planned for',
    cell: (item) =>
      item.on === null ? <span className="text-muted">No day set</span> : formatDay(item.on),
  },
  {
    key: 'phones',
    header: 'Out on',
    cell: (item) =>
      item.phones.length === 0 ? (
        <span className="text-muted">Not taken out</span>
      ) : (
        item.phones.join(' and ')
      ),
  },
];

function Phones({ devices, reload }: { devices: readonly Device[]; reload: () => void }) {
  const zone = useTenantTimeZone();
  const [stopping, setStopping] = useState<Device | null>(null);
  const inUse = devices.filter(({ stoppedAt }) => stoppedAt === null);
  if (inUse.length === 0) {
    return (
      <EmptyState title="No phone set up yet" headingLevel="h3">
        <p>
          Open this address on your phone, sign in, and follow the steps there:{' '}
          <span className="font-medium wrap-anywhere text-ink">
            {`${window.location.origin}${phonePage()}`}
          </span>
        </p>
      </EmptyState>
    );
  }
  const columns: readonly Column<Device>[] = [
    { key: 'name', header: 'Phone', rowHeader: true, cell: (device) => device.name },
    { key: 'out', header: 'Records on it', align: 'end', cell: (device) => device.recordsOut },
    {
      key: 'seen',
      header: 'Last online',
      cell: (device) => formatMoment(device.lastSeenAt, zone),
    },
    {
      key: 'stop',
      header: 'Lost or replaced?',
      cell: (device) => (
        <Button
          variant="dangerOutline"
          onClick={() => {
            setStopping(device);
          }}
        >
          Stop <span className="sr-only">{device.name}</span>
        </Button>
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <DataTable
        caption="Your phones in use"
        captionHidden
        columns={columns}
        rows={inUse}
        rowKey={(device) => device.id}
      />
      <p className="text-body text-muted">
        To set up another, open{' '}
        <span className="wrap-anywhere text-ink">{`${window.location.origin}${phonePage()}`}</span>{' '}
        on it.
      </p>
      {stopping !== null && (
        <StopPhone
          device={stopping}
          stop={async () => {
            await call(stopMyPhone, { params: { deviceId: stopping.id } });
            setStopping(null);
            reload();
          }}
          onClose={() => {
            setStopping(null);
          }}
        />
      )}
    </div>
  );
}

type Month = FieldOverview['months'][number];

const monthColumns: readonly Column<Month>[] = [
  { key: 'month', header: 'Month', rowHeader: true, cell: (row) => formatMonth(row.month, true) },
  { key: 'sent', header: 'Sent', align: 'end', cell: (row) => formatNumber(row.sent) },
  {
    key: 'clashed',
    header: 'Needed a choice',
    align: 'end',
    cell: (row) => formatNumber(row.clashed),
  },
  {
    key: 'photos',
    header: 'Photos',
    align: 'end',
    cell: (row) => formatNumber(row.photos),
  },
];

const whole = (value: number) => (Number.isInteger(value) ? formatNumber(value) : '');

function Year({ overview }: { overview: FieldOverview }) {
  const { months, whose } = overview;
  const sent = months.reduce((sum, month) => sum + month.sent, 0);
  const clashed = months.reduce((sum, month) => sum + month.clashed, 0);
  if (sent === 0) return null;
  const by = whose === 'mine' ? 'You sent' : 'Your organisation sent';
  return (
    <ChartPanel
      title="Sent from phones in the last 12 months"
      takeaway={`${by} ${counted(sent, 'record', 'records')}. ${
        clashed === 0
          ? 'None clashed with what a colleague had changed.'
          : `${counted(clashed, 'one', 'of them')} needed someone to choose between two answers.`
      }`}
      numbers={
        <DataTable
          caption="Records sent from phones, by month"
          columns={monthColumns}
          rows={months}
          rowKey={(row) => row.month}
        />
      }
    >
      <MonthColumns
        title="Records sent each month"
        series={[
          { key: 'straight', label: 'Went straight on the record', tone: 'info' },
          { key: 'clashed', label: 'Needed a choice', tone: 'warning' },
        ]}
        columns={months.map((row) => ({
          month: row.month,
          values: { straight: row.sent - row.clashed, clashed: row.clashed },
        }))}
        format={whole}
        formatMonth={(month) => formatMonth(month)}
        nameMonth={(month) => formatMonth(month, true)}
      />
    </ChartPanel>
  );
}

function Overview() {
  const { state, retry } = useLoad(loadLanding);
  return (
    <WhenLoaded state={state} label="Loading Field App" retry={retry}>
      {({ overview, devices }) => (
        <>
          {overview.waitingCount > 0 && (
            <Notice
              tone="warning"
              title={`${counted(overview.waitingCount, 'send needs', 'sends need')} someone to choose`}
              action={
                <LinkButton
                  to={`${SENDS_PATH}?status=waiting${overview.whose === 'everyone' ? '&whose=everyone' : ''}`}
                  variant="primary"
                >
                  Choose between answers
                </LinkButton>
              }
            >
              <p>
                A colleague changed the same answers while the phone was out. The record stays as it
                is until someone picks.
              </p>
            </Notice>
          )}
          <Stats
            label="Field App at a glance"
            items={[
              {
                label: 'Ready to take out',
                value: overview.upcomingCount,
                detail: 'Planned, with you going',
              },
              {
                label: 'On your phones',
                value: overview.recordsOut,
                detail:
                  overview.recordsOut === 0
                    ? `${counted(overview.phoneCount, 'phone', 'phones')} set up, nothing taken out`
                    : `On ${counted(overview.phoneCount, 'phone', 'phones')}, not sent back yet`,
              },
              {
                label: 'Waiting for a choice',
                value: overview.waitingCount,
                detail: overview.waitingCount === 0 ? 'Nothing clashes' : 'Two people, two answers',
              },
              {
                label: 'Usual time to arrive',
                value:
                  overview.middleMinutes === null
                    ? 'None sent yet'
                    : formatMinutes(overview.middleMinutes),
                detail: 'From finished on the phone to on the record',
              },
            ]}
          />
          <Panel title="Ready to take out">
            {overview.upcoming.length === 0 ? (
              <p className="text-body text-muted">
                Nothing yet. A monitoring visit appears here once it is planned and you are down as
                going.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                <DataTable
                  caption="Records you can take out, soonest first"
                  captionHidden
                  columns={workColumns}
                  rows={overview.upcoming}
                  rowKey={(item) => `${item.kind}:${item.recordId}`}
                />
                <p className="text-body text-muted">
                  {overview.upcomingCount > overview.upcoming.length &&
                    `${counted(overview.upcomingCount - overview.upcoming.length, 'more comes', 'more come')} after these. `}
                  Take them out on your phone while you have a signal.
                </p>
              </div>
            )}
          </Panel>
          <Panel title="Your phones">
            <Phones devices={devices} reload={retry} />
          </Panel>
          <Year overview={overview} />
        </>
      )}
    </WhenLoaded>
  );
}

export default function FieldPage() {
  const use = useCan('field.work.use');
  const settings = useCan('field.settings.manage');
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Field App"
        description="Take records out on a phone, fill them in where there is no signal, and send them back when there is one."
        actions={use && <OpenPhonePage variant="primary" />}
      >
        <FieldSections />
      </PageHeader>
      {use ? (
        <Overview />
      ) : (
        <Panel title="What you look after">
          <p className="text-body text-ink">
            {settings
              ? 'You set the rules phones keep, and can stop any phone that is lost. Taking records out needs a role that does the visits.'
              : 'Your role is for checking the work everyone sends from their phones. Opening that work needs a role that can take records out as well. Ask an administrator at your organisation for one.'}
          </p>
        </Panel>
      )}
    </div>
  );
}
