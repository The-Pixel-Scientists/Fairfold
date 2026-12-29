// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What members have logged in a year, against the target of their grade.
// Nothing happens to anyone who is behind: staff decide what to do.

import { PageHeader, Stats, Tag, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { Link } from '@pixel-scientists/ui';
import {
  anId,
  count,
  FilterSelect,
  named,
  None,
  oneOf,
  PagedTable,
  percent,
  SearchForm,
  useFilters,
  usePaged,
} from '@pixel-scientists/ui/tool';
import { useMemo, useState } from 'react';

import { formatAmount } from '../contracts/index.ts';
import type { DevelopmentRow, MemberChoices } from '../contracts/index.ts';
import { DevelopmentNav, NotRecorded, ReviewTag, yearLabel, yearsTo } from './development.tsx';
import { loadChoices, pageOfDevelopment } from './loaders.ts';
import { Gate } from './Page.tsx';
import { memberDevelopmentPath } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { nameOf } from './words.ts';

const known = {
  year: (value: string) => /^20\d\d$/.test(value),
  grade: anId,
  progress: oneOf(['met', 'behind', 'none']),
};

const columnsFor = (year: number | undefined, unit: string): readonly Column<DevelopmentRow>[] => [
  {
    key: 'member',
    header: 'Member',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
        <Link to={memberDevelopmentPath(row.member.id, year)}>{nameOf(row.member.party)}</Link>
        <span className="block text-sm text-muted">{row.grade}</span>
      </span>
    ),
  },
  {
    key: 'done',
    header: 'Logged',
    align: 'end',
    cell: (row) => formatAmount(row.done, unit),
  },
  {
    key: 'target',
    header: 'Target',
    align: 'end',
    cell: (row) =>
      row.target === null ? <None words="No target" /> : formatAmount(row.target, unit),
  },
  {
    key: 'met',
    header: 'So far',
    cell: (row) =>
      row.target === null ? (
        <None words="No target" />
      ) : row.done >= row.target ? (
        <Tag tone="success">Reached</Tag>
      ) : (
        <Tag tone="neutral">{`${formatAmount(row.target - row.done, unit)} to go`}</Tag>
      ),
  },
  {
    key: 'activities',
    header: 'Activities',
    align: 'end',
    cell: (row) => count(row.activities),
  },
  { key: 'plan', header: 'Plan', cell: (row) => (row.hasPlan ? 'Written' : <None />) },
  {
    key: 'review',
    header: 'Latest review',
    cell: (row) =>
      row.review === null ? <None words="Not in one" /> : <ReviewTag status={row.review} />,
  },
];

function List({ choices, startsOn }: { choices: MemberChoices; startsOn: string }) {
  const [filters, change] = useFilters(known);
  const [words, setWords] = useState('');
  const year = filters.year === undefined ? undefined : Number(filters.year);
  const paged = usePaged(
    pageOfDevelopment,
    JSON.stringify({
      grade: filters.grade,
      progress: filters.progress,
      year,
      ...(words === '' ? {} : { words }),
    }),
  );
  const { first } = paged;
  const unit = first?.unit ?? '';
  const columns = useMemo(() => columnsFor(year, unit), [year, unit]);
  const [current = 0, ...before] = yearsTo(startsOn);
  return (
    <div className="flex flex-col gap-4">
      <SearchForm
        filters={filters}
        onFilters={change}
        what="Members"
        label="Name"
        onSearch={setWords}
      >
        <FilterSelect
          label="Year"
          all={`${yearLabel(current, startsOn)}, now`}
          value={filters.year}
          options={before.map((each) => ({
            value: String(each),
            label: yearLabel(each, startsOn),
          }))}
          onChange={(next) => {
            change({ year: next });
          }}
        />
        <FilterSelect
          label="Grade"
          all="Every grade"
          value={filters.grade}
          options={named(choices.grades)}
          onChange={(grade) => {
            change({ grade });
          }}
        />
        <FilterSelect
          label="So far"
          all="Everyone"
          value={filters.progress}
          options={[
            { value: 'met', label: 'Reached the target' },
            { value: 'behind', label: 'Below the target' },
            { value: 'none', label: 'Logged nothing' },
          ]}
          onChange={(progress) => {
            change({ progress });
          }}
        />
      </SearchForm>
      {first !== null && first.withTarget > 0 && (
        <Stats
          label="Of everyone found"
          items={[
            { label: 'Have a target', value: count(first.withTarget) },
            {
              label: 'Have reached it',
              value: count(first.met),
              detail: percent(first.met, first.withTarget),
            },
          ]}
        />
      )}
      <PagedTable
        paged={paged}
        label="Loading what members logged"
        caption="What members logged in the year"
        columns={columns}
        rowKey={(row) => row.member.id}
        empty={
          <p className="text-body text-muted">
            {words !== '' || filters.grade !== undefined || filters.progress !== undefined
              ? 'No one matches. Try fewer filters.'
              : 'There are no people with a membership yet.'}
          </p>
        }
      />
    </div>
  );
}

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading professional development" retry={retry}>
      {(choices) =>
        choices.developmentStarts === null ? (
          <NotRecorded />
        ) : (
          <>
            <DevelopmentNav />
            <List choices={choices} startsOn={choices.developmentStarts} />
          </>
        )
      }
    </WhenLoaded>
  );
}

export default function DevelopmentPage() {
  return (
    <Gate permission="membership.development.read" title="Professional development">
      <PageHeader
        title="Professional development"
        description="Members whose grade has a target, and anyone else who has logged something."
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
