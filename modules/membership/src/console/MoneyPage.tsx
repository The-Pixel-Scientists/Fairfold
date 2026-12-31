// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What members were asked for and what they paid. Several amounts can be
// ticked and recorded as paid at once, from one bank statement.

import {
  BulkActionBar,
  Button,
  EmptyState,
  PageHeader,
  SaidNotice,
  Stats,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  FilterSelect,
  LinkButton,
  money,
  oneOf,
  PagedTable,
  SearchForm,
  useFilters,
  usePaged,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { chargeKinds, chargeStatuses, MAX_BULK } from '../contracts/index.ts';
import type { ChargeSummary, MemberChoices } from '../contracts/index.ts';
import { loadChoices, pageOfCharges } from './loaders.ts';
import { PayAllDialog, WriteOffDialog } from './MoneyDialogs.tsx';
import { Gate } from './Page.tsx';
import { STATEMENT_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { chargeColumns } from './tables.tsx';
import { chargeKindWords, chargeStatusWords, chargeWords, nameOf } from './words.ts';

const known = {
  status: oneOf(['all', 'overdue', 'ahead', ...chargeStatuses]),
  kind: oneOf(chargeKinds),
};

const none: ReadonlySet<string> = new Set();

const columns = chargeColumns(true);

function List({ choices }: { choices: MemberChoices }) {
  const collect = useCan('membership.money.manage');
  const [filters, change] = useFilters(known);
  // It opens on what is still to pay, the longest due first.
  const { status = 'open', ...others } = filters;
  const [words, setWords] = useState('');
  const [selected, setSelected] = useState(none);
  const [doing, setDoing] = useState<'pay' | 'write-off' | null>(null);
  const [said, setSaid] = useState('');
  const paged = usePaged(
    pageOfCharges,
    JSON.stringify({
      ...others,
      ...(status === 'all' ? {} : { status }),
      ...(words === '' ? {} : { words }),
    }),
  );
  const narrow = (next: Parameters<typeof change>[0]) => {
    setSelected(none);
    change(next);
  };
  const picked = paged.items.filter(({ id }) => selected.has(id));
  const wrongNumber = picked.length === 0 || picked.length > MAX_BULK;
  const { first } = paged;
  const dialog = {
    chargeIds: picked.map(({ id }) => id),
    total: money(
      picked.reduce((sum, { owedMinor }) => sum + owedMinor, 0),
      first?.currency ?? choices.currency,
    ),
    choices,
    onSaved: (next: string) => {
      setDoing(null);
      setSelected(none);
      setSaid(next);
      paged.retry();
    },
    onClose: () => {
      setDoing(null);
    },
  };
  return (
    <div className="flex flex-col gap-4">
      <SearchForm
        filters={filters}
        onFilters={change}
        what="Money"
        label="Member’s name or number"
        onSearch={(next) => {
          setSelected(none);
          setWords(next);
        }}
      >
        <FilterSelect
          label="Where it stands"
          all={chargeStatusWords.open.label}
          value={status === 'open' ? undefined : status}
          options={[
            { value: 'overdue', label: 'Late' },
            ...chargeStatuses
              .filter((value) => value !== 'open')
              .map((value) => ({ value, label: chargeStatusWords[value].label })),
            { value: 'ahead', label: 'Paid ahead, then left' },
            { value: 'all', label: 'Everything' },
          ]}
          onChange={(next) => {
            narrow({ status: next });
          }}
        />
        <FilterSelect
          label="What for"
          all="Anything"
          value={filters.kind}
          options={chargeKinds.map((value) => ({ value, label: chargeKindWords[value] }))}
          onChange={(kind) => {
            narrow({ kind });
          }}
        />
      </SearchForm>
      {first !== null && first.total > 0 && (
        <Stats
          label="Over everything found"
          items={[
            { label: 'Still to pay', value: money(first.owedMinor, first.currency) },
            { label: 'Of that, late', value: money(first.overdueMinor, first.currency) },
          ]}
        />
      )}
      <SaidNotice>{said}</SaidNotice>
      {collect && (
        <BulkActionBar
          count={selected.size}
          noun={{ one: 'amount', other: 'amounts' }}
          onClear={() => {
            setSelected(none);
          }}
        >
          <Button
            disabled={wrongNumber}
            onClick={() => {
              setDoing('pay');
            }}
          >
            Record as paid
          </Button>
          <Button
            variant="dangerOutline"
            disabled={wrongNumber}
            onClick={() => {
              setDoing('write-off');
            }}
          >
            Write off
          </Button>
        </BulkActionBar>
      )}
      <PagedTable
        paged={paged}
        label="Loading what members were asked for"
        caption="What members were asked for"
        columns={columns}
        rowKey={(row) => row.id}
        {...(collect
          ? {
              selection: {
                selected,
                onSelectedChange: setSelected,
                selectable: (row: ChargeSummary) => row.status === 'open',
                label: (row: ChargeSummary) =>
                  `Select ${chargeWords(row)}, ${nameOf(row.member.party)}`,
              },
            }
          : {})}
        empty={
          words !== '' || Object.keys(others).length > 0 || !['open', 'all'].includes(status) ? (
            <p className="text-body text-muted">Nothing matches. Try fewer filters.</p>
          ) : (
            <EmptyState
              title={status === 'open' ? 'Nothing is still to pay' : 'Nothing asked for yet'}
            >
              <p>
                Subscriptions appear here as people join and renew. To ask for something else, tick
                members in the Members list.
              </p>
            </EmptyState>
          )
        }
      />
      {doing === 'pay' && <PayAllDialog {...dialog} />}
      {doing === 'write-off' && <WriteOffDialog {...dialog} />}
    </div>
  );
}

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading the money" retry={retry}>
      {(choices) => <List choices={choices} />}
    </WhenLoaded>
  );
}

export default function MoneyPage() {
  const collect = useCan('membership.money.manage');
  return (
    <Gate permission="membership.records.read" title="Money">
      <PageHeader
        title="Money"
        description="What members were asked for and what they have paid. Fairfold records payments and does not take them."
        actions={collect && <LinkButton to={STATEMENT_PATH}>Match a bank statement</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
