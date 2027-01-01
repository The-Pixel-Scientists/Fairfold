// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  DateInput,
  ErrorSummary,
  FormDialog,
  FormField,
  Input,
  Notice,
  PageHeader,
  Panel,
  Select,
  Tag,
  Textarea,
  useAction,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  fundsMessages,
  MAX_FUND_TYPES,
  treatmentHints,
  treatmentLabels,
  treatments,
} from '../contracts/index.ts';
import type {
  FundRow,
  FundType,
  Period,
  SavedFundSettings,
  Treatment,
} from '../contracts/index.ts';
import { refuse } from './BudgetDialog.tsx';
import {
  closePeriod,
  loadFundSettings,
  loadPeriods,
  reopenPeriod,
  savePeriod,
  saveSettings,
} from './loaders.ts';
import { FundSections, FundsScreen } from './parts.tsx';
import { FUNDS_PATH } from './paths.ts';
import { formatDate, periodSpan, treatmentTones } from './words.ts';

/** A new type's key, made from its name and unlike any other: `held_on_trust`, `held_on_trust_2`. */
export function keyFor(label: string, taken: readonly string[]): string {
  const words = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 34);
  const base = words.length < 2 ? 'fund_type' : words;
  let key = base;
  for (let n = 2; taken.includes(key); n += 1) key = `${base}_${String(n)}`;
  return key;
}

function TypeDialog({
  type,
  settings,
  onClose,
  onSaved,
}: {
  type: FundType | null;
  settings: SavedFundSettings;
  onClose: () => void;
  onSaved: (settings: SavedFundSettings) => void;
}) {
  const [label, setLabel] = useState(type?.label ?? '');
  const [treatment, setTreatment] = useState<Treatment>(type?.treatment ?? 'restricted');
  const [description, setDescription] = useState(type?.description ?? '');
  const at = type === null ? settings.types.length : settings.types.indexOf(type);
  const field = (name: string) => `types.${String(at)}.${name}`;
  const form = useSubmit([field('label'), field('treatment'), field('description')], async () => {
    const saved: FundType = {
      key:
        type?.key ??
        keyFor(
          label,
          settings.types.map((each) => each.key),
        ),
      label,
      treatment,
      description,
      archived: type?.archived ?? false,
    };
    onSaved(
      await saveSettings(settings, {
        types:
          type === null
            ? [...settings.types, saved]
            : settings.types.map((each) => (each === type ? saved : each)),
      }),
    );
  });
  return (
    <FormDialog
      title={type === null ? 'Add a type of fund' : `Change ${type.label}`}
      submit={type === null ? 'Add type' : 'Save type'}
      form={form}
      onClose={onClose}
    >
      <FormField id={field('label')} label="Name" error={form.errorFor(field('label'))}>
        <Input
          value={label}
          onChange={(event) => {
            setLabel(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id={field('treatment')}
        label="How your accounts report it"
        hint={treatmentHints[treatment]}
        error={form.errorFor(field('treatment'))}
      >
        <Select
          value={treatment}
          onChange={(event) => {
            setTreatment(event.currentTarget.value as Treatment);
          }}
        >
          {treatments.map((each) => (
            <option key={each} value={each}>
              {treatmentLabels[each]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        id={field('description')}
        label="What it means here"
        optional
        hint="Shown to whoever adds a fund."
        error={form.errorFor(field('description'))}
      >
        <Textarea
          rows={3}
          value={description}
          onChange={(event) => {
            setDescription(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

function Types({
  settings,
  canManage,
  action,
  onSaved,
}: {
  settings: SavedFundSettings;
  canManage: boolean;
  action: Action;
  onSaved: (settings: SavedFundSettings) => void;
}) {
  const [open, setOpen] = useState<FundType | 'new' | null>(null);
  const columns: readonly Column<FundType>[] = [
    {
      key: 'label',
      header: 'Type',
      rowHeader: true,
      cell: (type) => (
        <span className="block min-w-48 wrap-anywhere whitespace-normal">
          {type.label} {type.archived && <Tag tone="neutral">Archived</Tag>}
          <span className="block text-sm font-normal text-muted">{type.description}</span>
        </span>
      ),
    },
    {
      key: 'treatment',
      header: 'In the accounts',
      cell: (type) => (
        <Tag tone={treatmentTones[type.treatment]}>{treatmentLabels[type.treatment]}</Tag>
      ),
    },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (type: FundType) => (
              <span className="flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    setOpen(type);
                  }}
                >
                  Change<span className="sr-only"> {type.label}</span>
                </Button>
                <Button
                  onClick={() =>
                    void action.run(
                      () =>
                        saveSettings(settings, {
                          types: settings.types.map((each) =>
                            each === type ? { ...type, archived: !type.archived } : each,
                          ),
                        }),
                      (saved) => {
                        onSaved(saved);
                        return type.archived
                          ? `${type.label} can be chosen again.`
                          : `${type.label} archived. Funds that have it keep it.`;
                      },
                    )
                  }
                >
                  {type.archived ? 'Bring back' : 'Archive'}
                  <span className="sr-only"> {type.label}</span>
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Types of fund"
      actions={
        canManage &&
        settings.types.length < MAX_FUND_TYPES && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add a type
          </Button>
        )
      }
    >
      <p className="text-body text-muted">
        Use your own names. Each type is reported in your accounts in one of four ways, which is
        what the warnings and totals go by.
      </p>
      <DataTable
        caption="Your types of fund"
        captionHidden
        columns={columns}
        rows={settings.types}
        rowKey={(type) => type.key}
      />
      {open !== null && (
        <TypeDialog
          type={open === 'new' ? null : open}
          settings={settings}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved);
            action.say('Types of fund saved.');
          }}
        />
      )}
    </Panel>
  );
}

function WarnDays({
  settings,
  canManage,
  onSaved,
}: {
  settings: SavedFundSettings;
  canManage: boolean;
  onSaved: (settings: SavedFundSettings) => void;
}) {
  const [days, setDays] = useState(String(settings.warnDays));
  const [filled, setFilled] = useState(settings);
  const form = useSubmit(['warnDays'], async () => {
    if (!/^\d{1,4}$/.test(days.trim())) refuse('warnDays', fundsMessages.warnDays);
    const saved = await saveSettings(filled, { warnDays: Number(days) });
    setFilled(saved);
    setDays(String(saved.warnDays));
    onSaved(saved);
  });
  return (
    <Panel title="Last days to spend">
      {canManage ? (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-3">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <FormField
            id="warnDays"
            label="Days ahead to say a fund's last day is coming up"
            error={form.errorFor('warnDays')}
          >
            <Input
              value={days}
              inputMode="numeric"
              autoComplete="off"
              className="max-w-24"
              onChange={(event) => {
                setDays(event.currentTarget.value);
              }}
            />
          </FormField>
          <div>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              Save days
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-body text-ink">
          A fund's last day to spend shows as coming up {settings.warnDays} days ahead.
        </p>
      )}
    </Panel>
  );
}

function IncomeFund({
  settings,
  funds,
  canManage,
  onSaved,
}: {
  settings: SavedFundSettings;
  funds: readonly FundRow[];
  canManage: boolean;
  onSaved: (settings: SavedFundSettings) => void;
}) {
  const [fundId, setFundId] = useState(settings.incomeFundId ?? '');
  const [filled, setFilled] = useState(settings);
  const form = useSubmit(['incomeFundId'], async () => {
    const saved = await saveSettings(filled, { incomeFundId: fundId === '' ? null : fundId });
    setFilled(saved);
    setFundId(saved.incomeFundId ?? '');
    onSaved(saved);
  });
  const chosen = funds.find((fund) => fund.id === settings.incomeFundId);
  const next = funds.find((fund) => fund.id === fundId);
  return (
    <Panel title="Income with no fund">
      {canManage ? (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-3">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <FormField
            id="incomeFundId"
            label="Fund that gifts go to when nobody chose one"
            hint="Usually your general fund. It counts gifts already recorded too, in the fund's own currency."
            error={form.errorFor('incomeFundId')}
            className="max-w-md"
          >
            <Select
              value={fundId}
              onChange={(event) => {
                setFundId(event.currentTarget.value);
              }}
            >
              <option value="">None, so they count in no fund</option>
              {funds.map((fund) => (
                <option key={fund.id} value={fund.id}>
                  {fund.name}
                </option>
              ))}
            </Select>
          </FormField>
          {settings.incomeFundId !== null && fundId !== settings.incomeFundId && (
            <Notice tone="warning" title="This moves what came in before today too">
              <p>
                Every gift with no fund, and its Gift Aid, stops counting in{' '}
                {chosen?.name ?? 'the fund it was in'}
                {next === undefined ? '' : ` and counts in ${next.name}`}, whenever it came in. What
                you already sent to your accounts stays as it was sent.
              </p>
              <p>
                Balances copied from your accounts stay as they are, so a gift can be in the balance
                of one fund and in what came into the other. Add a new balance to{' '}
                {next === undefined ? 'that fund' : 'both funds'} afterwards to put that right.
              </p>
            </Notice>
          )}
          <div>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              Save fund for income
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-body text-ink">
          {chosen === undefined
            ? 'Gifts with no fund chosen count in no fund.'
            : `Gifts with no fund chosen count in ${chosen.name}.`}
        </p>
      )}
    </Panel>
  );
}

function PeriodDialog({
  period,
  latest,
  onClose,
  onSaved,
}: {
  period: Period | null;
  /** The latest period there is, which a new one follows. */
  latest: Period | undefined;
  onClose: () => void;
  onSaved: (saved: Period) => void;
}) {
  const follows = latest === undefined ? null : nextPeriod(latest);
  const [name, setName] = useState(period?.name ?? '');
  const [startsOn, setStartsOn] = useState(period?.startsOn ?? follows?.startsOn ?? null);
  const [endsOn, setEndsOn] = useState(period?.endsOn ?? follows?.endsOn ?? null);
  const opened = useOpened(period);
  const form = useSubmit(['name', 'startsOn', 'endsOn'], async () => {
    const body = { name, startsOn: startsOn ?? '', endsOn: endsOn ?? '' };
    onSaved(await opened((options) => savePeriod(period?.id ?? null, body, options)));
  });
  return (
    <FormDialog
      title={period === null ? 'Add a period' : `Change ${period.name}`}
      description="A stretch of time you set budgets for, usually your financial year. Two periods never share a day."
      submit={period === null ? 'Add period' : 'Save period'}
      form={form}
      onClose={onClose}
    >
      <FormField id="name" label="Name" hint="Such as 2027 to 2028." error={form.errorFor('name')}>
        <Input
          value={name}
          onChange={(event) => {
            setName(event.currentTarget.value);
          }}
        />
      </FormField>
      <DateInput
        id="startsOn"
        legend="First day"
        value={startsOn ?? ''}
        onChange={setStartsOn}
        error={form.errorFor('startsOn')}
      />
      <DateInput
        id="endsOn"
        legend="Last day"
        value={endsOn ?? ''}
        onChange={setEndsOn}
        error={form.errorFor('endsOn')}
      />
    </FormDialog>
  );
}

/** The year that starts the day after a period ends, to offer as the next one. */
export function nextPeriod({ endsOn }: Pick<Period, 'endsOn'>): {
  startsOn: string;
  endsOn: string;
} {
  const start = new Date(`${endsOn}T00:00Z`);
  start.setUTCDate(start.getUTCDate() + 1);
  const end = new Date(start);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  end.setUTCDate(end.getUTCDate() - 1);
  return { startsOn: start.toISOString().slice(0, 10), endsOn: end.toISOString().slice(0, 10) };
}

function Periods({
  periods,
  canManage,
  action,
  onChanged,
}: {
  periods: readonly Period[];
  canManage: boolean;
  action: Action;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState<Period | 'new' | null>(null);
  const columns: readonly Column<Period>[] = [
    {
      key: 'name',
      header: 'Period',
      rowHeader: true,
      cell: (period) => (
        <>
          {period.name} {period.current && <Tag tone="info">Now</Tag>}{' '}
          {period.closedAt !== null && <Tag tone="neutral">Closed</Tag>}
        </>
      ),
    },
    { key: 'starts', header: 'First day', cell: (period) => formatDate(period.startsOn) },
    { key: 'ends', header: 'Last day', cell: (period) => formatDate(period.endsOn) },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (period: Period) => (
              <span className="flex flex-wrap gap-2">
                {period.closedAt === null && (
                  <Button
                    onClick={() => {
                      setOpen(period);
                    }}
                  >
                    Change<span className="sr-only"> {period.name}</span>
                  </Button>
                )}
                <Button
                  onClick={() =>
                    void action.run(
                      async () => {
                        const saved = await (period.closedAt === null ? closePeriod : reopenPeriod)(
                          period.id,
                        );
                        await onChanged();
                        return saved;
                      },
                      () =>
                        period.closedAt === null
                          ? `${period.name} closed. Its budgets stay as they are.`
                          : `${period.name} opened again.`,
                    )
                  }
                >
                  {period.closedAt === null ? 'Close' : 'Open again'}
                  <span className="sr-only"> {period.name}</span>
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Periods"
      actions={
        canManage && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add a period
          </Button>
        )
      }
    >
      <p className="text-body text-muted">
        Budgets are set for a period. Close one when its accounts are done and its budgets stay as
        they were.
      </p>
      <DataTable
        caption="Periods budgets are set for, latest first"
        captionHidden
        columns={columns}
        rows={periods}
        rowKey={(period) => period.id}
        empty={<p className="text-body text-muted">No periods yet.</p>}
      />
      {open !== null && (
        <PeriodDialog
          period={open === 'new' ? null : open}
          latest={periods[0]}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            void onChanged().then(() => {
              action.say(`${saved.name} saved, ${periodSpan(saved)}.`);
            });
          }}
        />
      )}
    </Panel>
  );
}

function Settings({ loaded }: { loaded: Awaited<ReturnType<typeof loadFundSettings>> }) {
  const [settings, setSettings] = useState(loaded.settings);
  const [periods, setPeriods] = useState(loaded.periods);
  const canManage = useCan('funds.funds.manage');
  const action = useAction();
  return (
    <>
      {action.said}
      <Periods
        periods={periods}
        canManage={canManage}
        action={action}
        onChanged={async () => {
          setPeriods((await loadPeriods()).periods);
        }}
      />
      <Types settings={settings} canManage={canManage} action={action} onSaved={setSettings} />
      <WarnDays
        settings={settings}
        canManage={canManage}
        onSaved={(saved) => {
          setSettings(saved);
          action.say('Days saved.');
        }}
      />
      <IncomeFund
        settings={settings}
        funds={loaded.funds}
        canManage={canManage}
        onSaved={(saved) => {
          setSettings(saved);
          action.say('Fund for income saved.');
        }}
      />
    </>
  );
}

/** What an organisation sets up once: its periods, its own types of fund and when to be warned. */
export default function SettingsPage() {
  const { state, retry } = useLoad(loadFundSettings);
  return (
    <FundsScreen title="Types and periods">
      <PageHeader
        title="Types and periods"
        description="The periods you budget for and your own names for your kinds of fund. How many people approve a move is set under Settings, Approvals."
        breadcrumbs={[{ label: 'Fund Accounting', to: FUNDS_PATH }, { label: 'Types and periods' }]}
      >
        <FundSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading types and periods" retry={retry}>
        {(loaded) => <Settings loaded={loaded} />}
      </WhenLoaded>
    </FundsScreen>
  );
}
