// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every member, and what can be done for several at once: asking for the
// next term, asking for some other money, and ending what was not renewed.

import {
  BulkActionBar,
  Button,
  EmptyState,
  PageHeader,
  SaidNotice,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  anId,
  FilterSelect,
  LinkButton,
  named,
  oneOf,
  PagedTable,
  SearchForm,
  useFilters,
  usePaged,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { MAX_BULK, partyKinds, standings, waitingFor } from '../contracts/index.ts';
import type { MemberChoices, MemberSummary } from '../contracts/index.ts';
import { loadChoices, pageOfMembers } from './loaders.ts';
import { AskMoneyDialog, LapseDialog, RenewDialog } from './MemberDialogs.tsx';
import { Gate } from './Page.tsx';
import { IMPORT_MEMBERS_PATH, NEW_MEMBER_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { memberColumns } from './tables.tsx';
import { nameOf, standingWords } from './words.ts';

const known = {
  standing: oneOf(standings),
  grade: anId,
  kind: oneOf(partyKinds),
  waiting: oneOf(waitingFor),
  owing: oneOf(['yes']),
};

const nobody: ReadonlySet<string> = new Set();

function List({ choices }: { choices: MemberChoices }) {
  const manage = useCan('membership.records.manage');
  const collect = useCan('membership.money.manage');
  const [filters, change] = useFilters(known);
  const [words, setWords] = useState('');
  const [selected, setSelected] = useState(nobody);
  const [doing, setDoing] = useState<'renew' | 'lapse' | 'money' | null>(null);
  const [said, setSaid] = useState('');
  const { owing, ...rest } = filters;
  const paged = usePaged(
    pageOfMembers,
    JSON.stringify({
      ...rest,
      ...(owing === undefined ? {} : { owing: true }),
      ...(words === '' ? {} : { words }),
    }),
  );
  const narrow = (next: Parameters<typeof change>[0]) => {
    setSelected(nobody);
    change(next);
  };
  const memberIds = paged.items.filter(({ id }) => selected.has(id)).map(({ id }) => id);
  const wrongNumber = memberIds.length === 0 || memberIds.length > MAX_BULK;
  const dialog = {
    memberIds,
    onSaved: (next: string) => {
      setDoing(null);
      setSelected(nobody);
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
        what="Members"
        label="Name or member number"
        onSearch={(next) => {
          setSelected(nobody);
          setWords(next);
        }}
      >
        <FilterSelect
          label="Where they stand"
          all="Everyone"
          value={filters.standing}
          options={standings.map((value) => ({ value, label: standingWords[value].label }))}
          onChange={(standing) => {
            narrow({ standing });
          }}
        />
        <FilterSelect
          label="Grade"
          all="Every grade"
          value={filters.grade}
          options={named(choices.grades)}
          onChange={(grade) => {
            narrow({ grade });
          }}
        />
        <FilterSelect
          label="Kind"
          all="People and organisations"
          value={filters.kind}
          options={[
            { value: 'person', label: 'People' },
            { value: 'organisation', label: 'Organisations' },
          ]}
          onChange={(kind) => {
            narrow({ kind });
          }}
        />
        <FilterSelect
          label="To see to"
          all="Anything"
          value={filters.waiting ?? (owing === undefined ? undefined : 'owing')}
          options={[
            { value: 'renewal', label: 'Due to renew soon' },
            { value: 'owing', label: 'Owes something' },
            { value: 'contact', label: 'Nobody to write to' },
          ]}
          onChange={(value) => {
            narrow({
              waiting: value === 'owing' ? '' : value,
              owing: value === 'owing' ? 'yes' : '',
            });
          }}
        />
      </SearchForm>
      <SaidNotice>{said}</SaidNotice>
      {(manage || collect) && (
        <BulkActionBar
          count={selected.size}
          noun={{ one: 'member', other: 'members' }}
          onClear={() => {
            setSelected(nobody);
          }}
        >
          {manage && (
            <Button
              disabled={wrongNumber}
              onClick={() => {
                setDoing('renew');
              }}
            >
              Ask them to renew
            </Button>
          )}
          {collect && (
            <Button
              disabled={wrongNumber}
              onClick={() => {
                setDoing('money');
              }}
            >
              Ask for another payment
            </Button>
          )}
          {manage && (
            <Button
              variant="dangerOutline"
              disabled={wrongNumber}
              onClick={() => {
                setDoing('lapse');
              }}
            >
              Let membership lapse
            </Button>
          )}
        </BulkActionBar>
      )}
      <PagedTable
        paged={paged}
        label="Loading members"
        caption="Members, newest first"
        columns={memberColumns(paged.first?.currency ?? choices.currency)}
        rowKey={(row) => row.id}
        {...(manage || collect
          ? {
              selection: {
                selected,
                onSelectedChange: setSelected,
                selectable: (row: MemberSummary) => row.status === 'member',
                label: (row: MemberSummary) => `Select ${nameOf(row.party)}`,
              },
            }
          : {})}
        empty={
          words !== '' || Object.keys(filters).length > 0 ? (
            <p className="text-body text-muted">No one matches. Try fewer filters.</p>
          ) : (
            <EmptyState
              title="No members yet"
              action={
                manage && (
                  <span className="flex flex-wrap gap-3">
                    <LinkButton to={IMPORT_MEMBERS_PATH} variant="primary">
                      Bring in members
                    </LinkButton>
                    <LinkButton to={NEW_MEMBER_PATH}>Add a member</LinkButton>
                  </span>
                )
              }
            >
              <p>
                People who join on the portal appear here. Bring in the members you have already
                from a spreadsheet, or add them one at a time.
              </p>
            </EmptyState>
          )
        }
      />
      {doing === 'renew' && <RenewDialog {...dialog} />}
      {doing === 'lapse' && <LapseDialog {...dialog} />}
      {doing === 'money' && <AskMoneyDialog {...dialog} choices={choices} />}
    </div>
  );
}

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading members" retry={retry}>
      {(choices) => <List choices={choices} />}
    </WhenLoaded>
  );
}

export default function MembersPage() {
  const manage = useCan('membership.records.manage');
  return (
    <Gate permission="membership.records.read" title="Members">
      <PageHeader
        title="Members"
        description="Every person and organisation that belongs, has applied or once did."
        actions={
          manage && (
            <>
              <LinkButton to={IMPORT_MEMBERS_PATH}>Bring in members</LinkButton>
              <LinkButton to={NEW_MEMBER_PATH}>Add a member</LinkButton>
            </>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
