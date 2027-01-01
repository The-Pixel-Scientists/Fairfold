// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Hours given. A member confirms what volunteers log, several at once, or
// sends them back with what needs changing.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  EmptyState,
  PageHeader,
  SaidNotice,
  Tag,
  useCan,
  useLoad,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  aDay,
  anId,
  AreaField,
  ChoiceField,
  chosen,
  ConfirmDialog,
  counted,
  FilterSelect,
  FormDialog,
  naming,
  oneOf,
  PagedTable,
  refuseFields,
  TextField,
  titled,
  topField,
  useFilters,
  useOpened,
  usePaged,
} from '@pixel-scientists/ui/tool';
import type { Paged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  changeVolunteerHours,
  formatDay,
  hoursStatuses,
  hoursText,
  logVolunteerHours,
  minutesOf,
  removeVolunteerHours,
  settleVolunteerHours,
} from '../contracts/index.ts';
import type { HoursEntry, HoursPage as Hours, RoleSummary } from '../contracts/index.ts';
import { loadRoles, pageOfHours } from './loaders.ts';
import { Gate } from './Page.tsx';
import { nameOf, VolunteerLink } from './PersonName.tsx';
import { SectionNav } from './SectionNav.tsx';
import { hoursWords } from './words.ts';
import { VolunteerField } from './VolunteerPicker.tsx';
import type { ChosenVolunteer } from './VolunteerPicker.tsx';

const known = {
  status: oneOf(hoursStatuses),
  mine: oneOf(['yes']),
  role: anId,
  volunteer: anId,
  from: aDay,
  to: aDay,
};

/** Logs hours for someone, or changes hours that are not confirmed. */
function HoursDialog({
  entry,
  roles,
  leadConfirms,
  onSaved,
  onClose,
}: {
  entry?: HoursEntry;
  roles: readonly RoleSummary[];
  /** Whether whoever looks after a role confirms its hours. */
  leadConfirms: boolean;
  onSaved: () => void;
  onClose: () => void;
}) {
  const today = todayIn(useTenantTimeZone());
  const [volunteer, setVolunteer] = useState<ChosenVolunteer | null>(
    entry === undefined
      ? null
      : { id: entry.volunteerId, name: nameOf(entry.person), roleIds: null },
  );
  const [draft, setDraft] = useState({
    roleId: entry?.role.id ?? '',
    workedOn: entry?.workedOn ?? today,
    hours: entry === undefined ? '' : String(Math.floor(entry.minutes / 60)),
    minutes: entry === undefined ? '' : String(entry.minutes % 60),
    note: entry?.note ?? '',
  });
  const set = (key: keyof typeof draft) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  const theirIds = volunteer?.roleIds ?? null;
  const theirs = theirIds === null ? roles : roles.filter(({ id }) => theirIds.includes(id));
  const opened = useOpened(entry);
  const form = useSubmit(
    ['volunteerId', 'roleId', 'workedOn', 'minutes', 'note'],
    naming(topField, async () => {
      const minutes = minutesOf(draft.hours, draft.minutes);
      const body = {
        volunteerId: chosen('volunteerId', volunteer?.id ?? '', 'Choose a volunteer.'),
        roleId: chosen('roleId', draft.roleId, 'Choose a role.'),
        workedOn: draft.workedOn,
        minutes: minutes ?? 0,
        note: draft.note,
      };
      if (minutes === null) {
        refuseFields([
          { field: 'minutes', message: 'Enter the hours and minutes as whole numbers.' },
        ]);
      }
      if (entry === undefined) await call(logVolunteerHours, { body });
      else {
        await opened((options) =>
          call(changeVolunteerHours, { params: { hoursId: entry.id }, body }, options),
        );
      }
      onSaved();
    }),
  );
  return (
    <FormDialog
      title={entry === undefined ? 'Log hours for a volunteer' : 'Change hours'}
      {...(entry === undefined
        ? {
            description: leadConfirms
              ? 'Hours you log for someone else count as confirmed, unless a colleague looks after the role. Then they wait for that colleague.'
              : 'Hours you log for someone else count as confirmed.',
          }
        : {})}
      submit="Save hours"
      form={form}
      onClose={onClose}
    >
      {entry === undefined ? (
        <VolunteerField
          volunteer={volunteer}
          onChange={(next) => {
            setVolunteer(next);
            setDraft({
              ...draft,
              roleId: next?.roleIds?.length === 1 ? (next.roleIds[0] ?? '') : '',
            });
          }}
          error={form.errorFor('volunteerId')}
        />
      ) : (
        <p className="text-body text-ink">{nameOf(entry.person)}</p>
      )}
      <ChoiceField
        form={form}
        id="roleId"
        label="Role"
        value={draft.roleId}
        onChange={set('roleId')}
        options={titled(theirs)}
      />
      <TextField
        form={form}
        id="workedOn"
        type="date"
        label="Day"
        max={today}
        value={draft.workedOn}
        onChange={set('workedOn')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          form={form}
          id="hours"
          type="number"
          label="Hours"
          value={draft.hours}
          onChange={set('hours')}
        />
        <TextField
          form={form}
          id="minutes"
          type="number"
          label="Minutes"
          value={draft.minutes}
          onChange={set('minutes')}
        />
      </div>
      <AreaField
        form={form}
        id="note"
        label="What they did (optional)"
        rows={3}
        value={draft.note}
        onChange={set('note')}
      />
    </FormDialog>
  );
}

function ReturnDialog({
  ids,
  onSaved,
  onClose,
}: {
  ids: readonly string[];
  onSaved: () => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const form = useSubmit(
    ['note'],
    naming(topField, async () => {
      await call(settleVolunteerHours, { body: { ids: [...ids], outcome: 'return', note } });
      onSaved();
    }),
  );
  return (
    <FormDialog
      title={`Send ${counted(ids.length, 'entry', 'entries')} back?`}
      description="The volunteer sees them on the portal with your note, and can change them and send them again."
      submit="Send back"
      form={form}
      onClose={onClose}
    >
      <AreaField
        form={form}
        id="note"
        label="What needs changing"
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

type Asking =
  | { kind: 'log' }
  | { kind: 'change'; entry: HoursEntry }
  | { kind: 'remove'; entry: HoursEntry }
  | { kind: 'confirm' }
  | { kind: 'return' };

function Table({
  paged,
  selected,
  setSelected,
  ask,
}: {
  paged: Paged<HoursEntry, Hours>;
  selected: ReadonlySet<string>;
  setSelected: (selected: ReadonlySet<string>) => void;
  ask: (asking: Asking) => void;
}) {
  const manage = useCan('volunteers.records.manage');
  const columns: readonly Column<HoursEntry>[] = [
    {
      key: 'person',
      header: 'Volunteer',
      rowHeader: true,
      cell: (row) => <VolunteerLink volunteerId={row.volunteerId} person={row.person} />,
    },
    { key: 'day', header: 'Day', cell: (row) => formatDay(row.workedOn) },
    { key: 'time', header: 'Time given', align: 'end', cell: (row) => hoursText(row.minutes) },
    {
      key: 'role',
      header: 'Role',
      cell: (row) => (
        <span className="block max-w-80 min-w-44 wrap-anywhere whitespace-normal">
          {row.role.title}
          {row.fromShift && <span className="text-sm text-muted"> (from a shift)</span>}
          {row.note !== '' && <span className="block text-sm text-muted">{row.note}</span>}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => (
        <span className="flex max-w-64 flex-col gap-1 min-w-32 wrap-anywhere whitespace-normal">
          <span>
            <Tag tone={hoursWords[row.status].tone}>{hoursWords[row.status].label}</Tag>
          </span>
          {row.returnNote !== '' && row.status === 'returned' && (
            <span className="text-sm text-muted">{row.returnNote}</span>
          )}
          {row.waitsFor !== null && (
            <span className="text-sm text-muted">{`${row.waitsFor.name} confirms these`}</span>
          )}
          {row.shiftMinutes !== null && (
            <span className="text-sm font-medium text-warning">
              {`${hoursText(row.shiftMinutes)} from a shift that day is already recorded. Check this is not the same time.`}
            </span>
          )}
          {row.beforeStart && (
            <span className="text-sm font-medium text-warning">
              This is before the day they started in this role.
            </span>
          )}
        </span>
      ),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: HoursEntry) =>
              row.status !== 'confirmed' && (
                <span className="flex gap-2">
                  <Button
                    onClick={() => {
                      ask({ kind: 'change', entry: row });
                    }}
                  >
                    Change{' '}
                    <span className="sr-only">{`${nameOf(row.person)}, ${formatDay(row.workedOn)}`}</span>
                  </Button>
                  <Button
                    variant="dangerOutline"
                    onClick={() => {
                      ask({ kind: 'remove', entry: row });
                    }}
                  >
                    Remove{' '}
                    <span className="sr-only">{`${nameOf(row.person)}, ${formatDay(row.workedOn)}`}</span>
                  </Button>
                </span>
              ),
          },
        ]
      : []),
  ];
  const confirmable = (row: HoursEntry) => row.status === 'logged' && row.waitsFor === null;
  const waiting = paged.items.some(confirmable);
  return (
    <PagedTable
      paged={paged}
      label="Loading hours"
      caption="Hours given, newest first"
      columns={columns}
      rowKey={(row) => row.id}
      {...(manage && waiting
        ? {
            selection: {
              selected,
              onSelectedChange: setSelected,
              selectable: confirmable,
              label: (row: HoursEntry) =>
                `Select ${nameOf(row.person)}, ${formatDay(row.workedOn)}`,
            },
          }
        : {})}
      empty={
        <EmptyState title="No hours here">
          <p>
            Hours appear when a volunteer logs them on the portal, when you record who came to a
            shift, or when you log them for someone.
          </p>
        </EmptyState>
      }
    />
  );
}

function List({ roles }: { roles: readonly RoleSummary[] }) {
  const manage = useCan('volunteers.records.manage');
  const [filters, change] = useFilters(known);
  const [round, setRound] = useState(0);
  // The round is part of the key only to read the list again after a change.
  const paged = usePaged(pageOfHours, `${JSON.stringify(filters)}${' '.repeat(round)}`);
  const leadConfirms = paged.first?.leadConfirms ?? false;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState('');
  const close = () => {
    setAsking(null);
  };
  const done = (words: string) => () => {
    setSelected(new Set());
    setAsking(null);
    setSaid(words);
    setRound((n) => n + 1);
  };
  const chosenMinutes = paged.items.reduce(
    (sum, { id, minutes }) => (selected.has(id) ? sum + minutes : sum),
    0,
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <FilterSelect
          label="Status"
          all="Every status"
          value={filters.status}
          options={hoursStatuses.map((status) => ({
            value: status,
            label: hoursWords[status].label,
          }))}
          onChange={(status) => {
            setSelected(new Set());
            change({ status });
          }}
        />
        <FilterSelect
          label="Role"
          all="Every role"
          value={filters.role}
          options={roles.map(({ id, title }) => ({ value: id, label: title }))}
          onChange={(role) => {
            setSelected(new Set());
            change({ role });
          }}
        />
        {manage && (leadConfirms || filters.mine !== undefined) && (
          <FilterSelect
            label="Who confirms them"
            all="Anyone"
            value={filters.mine}
            options={[{ value: 'yes', label: 'I can confirm them now' }]}
            onChange={(mine) => {
              setSelected(new Set());
              change({ mine });
            }}
          />
        )}
        {filters.volunteer !== undefined && (
          <Button
            onClick={() => {
              change({ volunteer: '' });
            }}
          >
            Show everyone’s hours
          </Button>
        )}
        {manage && (
          <Button
            onClick={() => {
              setAsking({ kind: 'log' });
            }}
          >
            Log hours
          </Button>
        )}
      </div>
      <SaidNotice>{said}</SaidNotice>
      {paged.first !== null && paged.status === 'ready' && paged.items.length > 0 && (
        <p className="text-body text-ink">
          {`${hoursText(paged.first.minutes)} in all, across ${counted(paged.first.total, 'entry', 'entries')}.`}
        </p>
      )}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-divider bg-sunken p-3">
          <p className="text-body text-ink">
            {`${counted(selected.size, 'entry', 'entries')} chosen, ${hoursText(chosenMinutes)}`}
          </p>
          <Button
            variant="primary"
            onClick={() => {
              setAsking({ kind: 'confirm' });
            }}
          >
            Confirm hours
          </Button>
          <Button
            onClick={() => {
              setAsking({ kind: 'return' });
            }}
          >
            Send back
          </Button>
        </div>
      )}
      <Table paged={paged} selected={selected} setSelected={setSelected} ask={setAsking} />
      {asking?.kind === 'log' && (
        <HoursDialog
          roles={roles}
          leadConfirms={leadConfirms}
          onSaved={done('The hours are logged.')}
          onClose={close}
        />
      )}
      {asking?.kind === 'change' && (
        <HoursDialog
          entry={asking.entry}
          roles={roles}
          leadConfirms={leadConfirms}
          onSaved={done('The hours are changed.')}
          onClose={close}
        />
      )}
      {asking?.kind === 'return' && (
        <ReturnDialog
          ids={[...selected]}
          onSaved={done('The hours are sent back.')}
          onClose={close}
        />
      )}
      {asking?.kind === 'confirm' && (
        <ConfirmDialog
          title={`Confirm ${hoursText(chosenMinutes)}?`}
          description={`${counted(selected.size, 'entry', 'entries')}. Confirmed hours count in the figures and cannot be changed.`}
          submit="Confirm hours"
          onClose={close}
          action={async () => {
            await call(settleVolunteerHours, {
              body: { ids: [...selected], outcome: 'confirm', note: '' },
            });
            done('The hours are confirmed.')();
          }}
        />
      )}
      {asking?.kind === 'remove' && (
        <ConfirmDialog
          title="Remove these hours?"
          description={`${nameOf(asking.entry.person)}, ${hoursText(asking.entry.minutes)} on ${formatDay(asking.entry.workedOn)}. They cannot be brought back.`}
          submit="Remove hours"
          tone="danger"
          onClose={close}
          action={async () => {
            await call(removeVolunteerHours, { params: { hoursId: asking.entry.id } });
            done('The hours are removed.')();
          }}
        />
      )}
    </div>
  );
}

function Body() {
  const { state, retry } = useLoad(loadRoles);
  return (
    <WhenLoaded state={state} label="Loading hours" retry={retry}>
      {({ roles }) => <List roles={roles} />}
    </WhenLoaded>
  );
}

export default function HoursPage() {
  return (
    <Gate permission="volunteers.records.read" title="Hours">
      <PageHeader
        title="Hours"
        description="Time given, logged by volunteers or for them. Tick the entries waiting to be confirmed to confirm several at once."
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
