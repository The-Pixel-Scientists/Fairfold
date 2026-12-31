// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Notice,
  PageHeader,
  Select,
  Tag,
  Textarea,
  useBaseCurrency,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  createDelegationRule,
  DEFAULT_APPROVERS,
  DELEGATION_WARNING_DAYS,
  delegatedActionLabels,
  delegatedActions,
  holderKinds,
  MAX_APPROVERS,
  removeDelegationRule,
  updateDelegationRule,
} from '../contracts/index.ts';
import type {
  DelegatedAction,
  DelegationHolders,
  DelegationRule,
  HolderKind,
} from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { loadDelegations } from './loaders.ts';
import type { DelegationsData } from './loaders.ts';
import { FormDialog, Gate, None, RemoveDialog, RowButton } from './Page.tsx';
import { GOVERNANCE_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { naming, topField } from './problems.ts';
import {
  approversText,
  ceilingText,
  formatCeiling,
  formatDay,
  holderKindWords,
  parseCeiling,
  parseWhole,
} from './words.ts';

const FIELDS = [
  'duty',
  'action',
  'ceilingMinor',
  'approvers',
  'holderKind',
  'holder',
  'endsOn',
  'note',
];
const NO_ACTION = '';
const holderLists = { role: 'roles', team: 'teams', board: 'boards' } as const;

/** Sets a rule or, given one, changes it. */
function RuleDialog({
  rule,
  holders,
  onClose,
  onSaved,
}: {
  rule?: DelegationRule;
  holders: DelegationHolders;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [duty, setDuty] = useState(rule?.duty ?? '');
  const [action, setAction] = useState<DelegatedAction | typeof NO_ACTION>(
    rule?.action ?? NO_ACTION,
  );
  const currency = useBaseCurrency();
  const [ceiling, setCeiling] = useState(ceilingText(rule?.ceilingMinor ?? null, currency));
  const [approvers, setApprovers] = useState(String(rule?.approvers ?? DEFAULT_APPROVERS));
  const [holderKind, setHolderKind] = useState<HolderKind>(rule?.holderKind ?? 'role');
  const [holder, setHolder] = useState(rule?.holder ?? '');
  const [note, setNote] = useState(rule?.note ?? '');
  const [endsOn, setEndsOn] = useState(rule?.endsOn ?? '');
  const options = holders[holderLists[holderKind]];
  const role = holderKind === 'role' ? holders.roles.find(({ id }) => id === holder) : undefined;
  const cannot = role !== undefined && action !== NO_ACTION && !role.approves.includes(action);

  const opened = useOpened(rule);

  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const problems: FieldProblem[] = [];
      const limit = parseCeiling(ceiling, currency);
      if ('problem' in limit) problems.push({ field: 'ceilingMinor', message: limit.problem });
      const count = parseWhole(
        approvers,
        1,
        MAX_APPROVERS,
        `Enter how many approvers it takes, from 1 to ${String(MAX_APPROVERS)}.`,
      );
      if ('problem' in count) problems.push({ field: 'approvers', message: count.problem });
      if (holder === '') {
        problems.push({ field: 'holder', message: 'Choose who holds this authority.' });
      }
      refuse(problems);
      const body = {
        duty,
        action: action === NO_ACTION ? null : action,
        ceilingMinor: 'value' in limit ? limit.value : null,
        approvers: 'value' in count ? count.value : DEFAULT_APPROVERS,
        holderKind,
        holder,
        note,
        endsOn: endsOn === '' ? null : endsOn,
      };
      if (rule === undefined) await call(createDelegationRule, { body });
      else {
        await opened((options) =>
          call(updateDelegationRule, { params: { ruleId: rule.id }, body }, options),
        );
      }
      onSaved();
    }),
  );

  return (
    <FormDialog
      title={rule === undefined ? 'Add a rule' : 'Change this rule'}
      description="One line of your scheme of delegation: what can be approved, up to how much, and by whom."
      submit={rule === undefined ? 'Add rule' : 'Save rule'}
      form={form}
      onClose={onClose}
    >
      <FormField
        id="duty"
        label="What is approved"
        hint="In your own words, such as Approve a grant award or Sign a lease."
        error={form.errorFor('duty')}
      >
        <Input
          value={duty}
          onChange={(event) => {
            setDuty(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="action"
        label="Applies to"
        hint="Choose an approval for this rule to be checked when someone approves it here. Choose none to keep the rule as a record."
        error={form.errorFor('action')}
      >
        <Select
          value={action}
          onChange={(event) => {
            setAction(event.currentTarget.value as DelegatedAction | typeof NO_ACTION);
          }}
        >
          <option value={NO_ACTION}>None, a record only</option>
          {delegatedActions.map((value) => (
            <option key={value} value={value}>
              {delegatedActionLabels[value]}
            </option>
          ))}
        </Select>
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="ceilingMinor"
          label="Up to"
          optional
          hint="In your base currency, set in Settings, Currencies. Leave empty for any amount."
          error={form.errorFor('ceilingMinor')}
        >
          <Input
            inputMode="decimal"
            value={ceiling}
            onChange={(event) => {
              setCeiling(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id="approvers"
          label="Approvers needed"
          hint="How many people it takes together."
          error={form.errorFor('approvers')}
        >
          <Input
            inputMode="numeric"
            value={approvers}
            onChange={(event) => {
              setApprovers(event.currentTarget.value);
            }}
          />
        </FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="holderKind" label="Held by" error={form.errorFor('holderKind')}>
          <Select
            value={holderKind}
            onChange={(event) => {
              setHolderKind(event.currentTarget.value as HolderKind);
              setHolder('');
            }}
          >
            {holderKinds.map((kind) => (
              <option key={kind} value={kind}>
                {holderKindWords[kind]}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          id="holder"
          label="Which one"
          hint={
            options.length === 0
              ? 'There are none to choose yet. Add one first, or choose another kind.'
              : undefined
          }
          error={form.errorFor('holder')}
        >
          <Select
            value={holder}
            onChange={(event) => {
              setHolder(event.currentTarget.value);
            }}
          >
            <option value="">Choose from the list</option>
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      {cannot && (
        <Notice tone="warning" title={`${role.name} cannot approve this on its own`}>
          <p>
            Only people who hold another role that can approve it would be able to. If nobody does,
            it waits and nobody is asked. Choose another role, or see what each one may do on the
            Team page.
          </p>
        </Notice>
      )}
      <FormField
        id="endsOn"
        label="Holds until"
        optional
        hint={`The last day this authority holds, such as when your scheme is next reviewed. After it, the rule no longer counts. You are warned ${String(DELEGATION_WARNING_DAYS)} days before. Leave empty if it does not end.`}
        error={form.errorFor('endsOn')}
      >
        <Input
          type="date"
          value={endsOn}
          onChange={(event) => {
            setEndsOn(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="note"
        label="Note"
        optional
        hint="Such as the policy this comes from. Leave out people's names."
        error={form.errorFor('note')}
      >
        <Textarea
          rows={2}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

/** When a rule ends, with a warning as it comes near or once it has passed. */
export function HoldsUntil({ rule }: { rule: DelegationRule }) {
  if (rule.endsOn === null || rule.daysLeft === null) return <None />;
  const days = rule.daysLeft;
  return (
    <span className="flex flex-wrap items-baseline gap-2">
      {formatDay(rule.endsOn)}
      {days < 0 ? (
        <Tag tone="danger">Ended</Tag>
      ) : days <= DELEGATION_WARNING_DAYS ? (
        <Tag tone="warning">{days === 0 ? 'Ends today' : `Ends in ${String(days)} days`}</Tag>
      ) : null}
    </span>
  );
}

function Delegations({ initial, manage }: { initial: DelegationsData; manage: boolean }) {
  const [data, setData] = useState(initial);
  const [open, setOpen] = useState<
    'new' | { change: DelegationRule } | { remove: DelegationRule } | null
  >(null);
  const { rules, holders } = data;
  const close = () => {
    setOpen(null);
  };
  const reload = async () => {
    setData(await loadDelegations(manage));
  };
  const saved = () => {
    close();
    void reload();
  };

  const columns: readonly Column<DelegationRule>[] = [
    {
      key: 'duty',
      header: 'What is approved',
      rowHeader: true,
      cell: (row) => (
        <span className="flex min-w-48 max-w-96 flex-col wrap-anywhere whitespace-normal">
          {row.duty}
          {row.note !== '' && <span className="text-sm font-normal text-muted">{row.note}</span>}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Applies to',
      cell: (row) =>
        row.action === null ? (
          <None />
        ) : (
          <span className="block min-w-24 max-w-40 wrap-anywhere whitespace-normal">
            {delegatedActionLabels[row.action]}
          </span>
        ),
    },
    {
      key: 'ceiling',
      header: 'Amount',
      cell: (row) => formatCeiling(row.ceilingMinor, row.currency),
    },
    {
      key: 'holder',
      header: 'Held by',
      cell: (row) => (
        <span className="block min-w-24 max-w-40 wrap-anywhere whitespace-normal">
          {row.holderName}
        </span>
      ),
    },
    { key: 'approvers', header: 'Needs', cell: (row) => approversText(row.approvers) },
    { key: 'until', header: 'Holds until', cell: (row) => <HoldsUntil rule={row} /> },
    ...(manage && holders !== null
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            cell: (row: DelegationRule) => (
              <span className="flex flex-wrap gap-1">
                <RowButton
                  label="Change"
                  target={row.duty}
                  onClick={() => {
                    setOpen({ change: row });
                  }}
                />
                <RowButton
                  label="Remove"
                  target={row.duty}
                  onClick={() => {
                    setOpen({ remove: row });
                  }}
                />
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance', to: GOVERNANCE_PATH },
          { label: 'Delegated authority' },
        ]}
        title="Delegated authority"
        description="Who may approve what, up to how much, and how many people it takes. Each rule is held by a role, a team or a board, so it follows your structure rather than named people."
        actions={
          manage &&
          holders !== null && (
            <Button
              variant="primary"
              onClick={() => {
                setOpen('new');
              }}
            >
              Add a rule
            </Button>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <Notice
        tone="info"
        title={`With no rule, an approval takes ${String(DEFAULT_APPROVERS)} people`}
      >
        Where you set no rule for an approval, any {String(DEFAULT_APPROVERS)} people who are
        allowed to approve it may do so together. Add rules to say who, and up to how much. A rule
        that has ended no longer counts, and once every rule for an approval has ended, no one may
        approve it until you renew one.
      </Notice>
      {rules.some((rule) => rule.action === 'award') &&
        !rules.some((rule) => rule.action === 'variation') && (
          <Notice tone="warning" title="Changes to an award have no rule">
            Your rules cover awards when they are made, and not a change to one afterwards. Any{' '}
            {String(DEFAULT_APPROVERS)} people who are allowed to approve a change can raise an
            award to any size. Add a rule that applies to “{delegatedActionLabels.variation}”.
          </Notice>
        )}
      {rules.length === 0 ? (
        <EmptyState title="No rules yet">
          <p>
            {manage
              ? 'Add a rule for each line of your scheme of delegation, such as awards up to £10,000 approved by one role and anything larger by your board.'
              : 'No rules have been set. Ask an administrator to add your scheme of delegation.'}
          </p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Delegation rules"
          captionHidden
          columns={columns}
          rows={rules}
          rowKey={(row) => row.id}
        />
      )}
      {holders !== null && open === 'new' && (
        <RuleDialog holders={holders} onClose={close} onSaved={saved} />
      )}
      {holders !== null && open !== null && open !== 'new' && 'change' in open && (
        <RuleDialog rule={open.change} holders={holders} onClose={close} onSaved={saved} />
      )}
      {open !== null && open !== 'new' && 'remove' in open && (
        <RemoveDialog
          title="Remove this rule?"
          description={`${open.remove.duty}, ${formatCeiling(open.remove.ceilingMinor, open.remove.currency).toLowerCase()}, held by ${open.remove.holderName}.`}
          submit="Remove rule"
          onClose={close}
          action={async () => {
            await call(removeDelegationRule, { params: { ruleId: open.remove.id } });
            close();
            await reload();
          }}
        />
      )}
    </>
  );
}

function LoadedDelegations() {
  const manage = useCan('governance.delegations.manage');
  const { state, retry } = useLoad(loadDelegations, manage);
  return (
    <WhenLoaded state={state} label="Loading delegated authority" retry={retry}>
      {(loaded) => <Delegations initial={loaded} manage={manage} />}
    </WhenLoaded>
  );
}

/** The organisation's scheme of delegation, one rule a row. */
export default function DelegationsPage() {
  return (
    <Gate permission="governance.records.read" title="Delegated authority">
      <LoadedDelegations />
    </Gate>
  );
}
