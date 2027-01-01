// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every phone set up in the organisation, for whoever has to act when one is lost.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  Notice,
  PageHeader,
  RadioGroup,
  useLoad,
  useNavigate,
  useSearch,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { deviceQuerySchema, listPhones, stopPhone } from '../contracts/index.ts';
import type { Device, DeviceQuery } from '../contracts/index.ts';
import { FieldSections, Gate, useMore } from './Page.tsx';
import { DEVICES_PATH, FIELD_PATH } from './paths.ts';
import { StopPhone } from './StopPhone.tsx';
import { counted, formatMoment } from './words.ts';

type State = NonNullable<DeviceQuery['state']>;

const loadPhones = (state: State) => call(listPhones, { query: { state } });
type Page = Awaited<ReturnType<typeof loadPhones>>;

function Phones({ first, shown, reload }: { first: Page; shown: State; reload: () => void }) {
  const zone = useTenantTimeZone();
  const [stopping, setStopping] = useState<Device | null>(null);
  const { rows, pager } = useMore(
    { rows: first.devices, next: first.nextCursor },
    async (cursor) => {
      const page = await call(listPhones, { query: { state: shown, cursor } });
      return { rows: page.devices, next: page.nextCursor };
    },
  );
  const columns: readonly Column<Device>[] = [
    {
      key: 'member',
      header: 'Member',
      rowHeader: true,
      cell: (device) => device.member.name ?? 'A former member',
    },
    { key: 'name', header: 'Phone', cell: (device) => device.name },
    { key: 'setUp', header: 'Set up', cell: (device) => formatMoment(device.setUpAt, zone) },
    { key: 'seen', header: 'Last online', cell: (device) => formatMoment(device.lastSeenAt, zone) },
    ...(shown === 'in_use'
      ? ([
          {
            key: 'out',
            header: 'Records on it',
            align: 'end',
            cell: (device) => device.recordsOut,
          },
          {
            key: 'stop',
            header: 'Lost?',
            cell: (device) => (
              <Button
                variant="dangerOutline"
                onClick={() => {
                  setStopping(device);
                }}
              >
                Stop{' '}
                <span className="sr-only">
                  {device.name}, {device.member.name ?? 'a former member'}
                </span>
              </Button>
            ),
          },
        ] satisfies Column<Device>[])
      : ([
          {
            key: 'stopped',
            header: 'Stopped',
            cell: (device) =>
              device.stoppedAt === null ? (
                ''
              ) : (
                <span className="flex flex-col">
                  {formatMoment(device.stoppedAt, zone)}
                  <span className="text-sm text-muted">
                    By {device.stoppedBy?.name ?? 'a former member'}
                  </span>
                </span>
              ),
          },
        ] satisfies Column<Device>[])),
  ];
  if (rows.length === 0) {
    return (
      <EmptyState title={shown === 'in_use' ? 'No phones in use' : 'No phones stopped'}>
        <p>
          {shown === 'in_use'
            ? 'A phone appears here once a member sets it up in Field App.'
            : 'A phone that a member or an administrator stops is kept here.'}
        </p>
      </EmptyState>
    );
  }
  return (
    <>
      <p role="status" className="text-body text-muted">
        Showing {counted(rows.length, 'phone', 'phones')}.
      </p>
      <DataTable
        caption={shown === 'in_use' ? 'Phones in use' : 'Phones stopped'}
        captionHidden
        columns={columns}
        rows={rows}
        rowKey={(device) => device.id}
      />
      {pager}
      {stopping !== null && (
        <StopPhone
          device={stopping}
          stop={async () => {
            await call(stopPhone, { params: { deviceId: stopping.id } });
            setStopping(null);
            reload();
          }}
          onClose={() => {
            setStopping(null);
          }}
        />
      )}
    </>
  );
}

function Loaded({ shown }: { shown: State }) {
  const { state, retry } = useLoad(loadPhones, shown);
  return (
    <WhenLoaded state={state} label="Loading phones" retry={retry}>
      {(page) => (
        <Phones
          key={page.devices.map(({ id }) => id).join()}
          first={page}
          shown={shown}
          reload={retry}
        />
      )}
    </WhenLoaded>
  );
}

export default function DevicesPage() {
  const search = useSearch(deviceQuerySchema);
  const navigate = useNavigate();
  const shown: State = (search.success ? search.data.state : undefined) ?? 'in_use';
  return (
    <Gate permission="field.settings.manage" title="Phones">
      <PageHeader
        breadcrumbs={[{ label: 'Field App', to: FIELD_PATH }, { label: 'Phones' }]}
        title="Phones"
        description="Every phone members have set up to take records out."
      >
        <FieldSections />
      </PageHeader>
      <Notice title="A phone with no signal cannot be wiped from here" icon="lock">
        <p>
          Stopping a phone deletes everything on it the next time it is opened with a signal, even
          if its member has been suspended. Until then it is protected by its passcode, by erasing
          itself after too many wrong tries, and by records running out. Ask members to keep a
          screen lock on their phones as well.
        </p>
      </Notice>
      <RadioGroup
        legend="Show"
        name="state"
        value={shown}
        onValueChange={(value) => {
          navigate(value === 'in_use' ? DEVICES_PATH : `${DEVICES_PATH}?state=${value}`);
        }}
        options={[
          { value: 'in_use', label: 'In use' },
          { value: 'stopped', label: 'Stopped' },
        ]}
      />
      <Loaded key={shown} shown={shown} />
    </Gate>
  );
}
