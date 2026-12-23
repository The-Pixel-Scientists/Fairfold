// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A profile's sections as plain facts. The organisation's own page, the
// share its approver reads and the copy a funder holds all show them from
// here, so what was approved looks the same wherever it is read.

import { DataTable, LongText, SummaryList, Tag } from '@pixel-scientists/ui';
import type { Column, SummaryItem } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import type { SharedContent, SharedPerson } from '../contracts/index.ts';
import { None } from './Page.tsx';
import { addressLines, formatDay } from './words.ts';

type Details = NonNullable<SharedContent['details']>;
type Contact = NonNullable<SharedContent['contact']>;

const said = (value: string | null): ReactNode => value ?? <None words="Not given" />;

const long = (value: string | null, label: string): ReactNode =>
  value === null ? <None words="Not given" /> : <LongText label={label}>{value}</LongText>;

export function DetailsList({ name, details }: { name: string; details: Details }) {
  return (
    <SummaryList
      items={[
        { term: 'Name', value: name },
        { term: 'Also known as', value: said(details.otherName) },
        { term: 'Kind of organisation', value: said(details.legalForm) },
        { term: 'Charity number', value: said(details.charityNumber) },
        { term: 'Company number', value: said(details.companyNumber) },
        {
          term: 'Founded',
          value: said(details.foundedOn === null ? null : formatDay(details.foundedOn)),
        },
        { term: 'What it is for', value: long(details.purpose, 'What it is for') },
        { term: 'What it does', value: long(details.activities, 'What it does') },
        { term: 'Who it helps', value: long(details.beneficiaries, 'Who it helps') },
        { term: 'Where it works', value: said(details.worksIn) },
      ]}
    />
  );
}

export function ContactList({ contact }: { contact: Contact }) {
  const lines = addressLines(contact);
  const items: SummaryItem[] = [
    { term: 'Email', value: said(contact.email) },
    { term: 'Phone', value: said(contact.phone) },
    { term: 'Website', value: said(contact.website) },
    {
      term: 'Address',
      value:
        lines.length === 0 ? (
          <None words="Not given" />
        ) : (
          lines.map((line, index) => (
            <span key={index} className="block">
              {line}
            </span>
          ))
        ),
    },
  ];
  return <SummaryList items={items} />;
}

/** What somebody is besides their role, as tags. */
export function PersonTags({
  person,
}: {
  person: Pick<SharedPerson, 'isTrustee' | 'isMainContact' | 'isSignatory'>;
}) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {person.isMainContact && <Tag tone="info">Main contact</Tag>}
      {person.isTrustee && <Tag>Trustee</Tag>}
      {person.isSignatory && <Tag>Can sign agreements</Tag>}
    </span>
  );
}

const peopleColumns: readonly Column<SharedPerson>[] = [
  {
    key: 'name',
    header: 'Name',
    rowHeader: true,
    cell: (row) => row.name ?? <None words="Name erased" />,
  },
  { key: 'role', header: 'Role', cell: (row) => row.role },
  { key: 'also', header: 'Also', cell: (row) => <PersonTags person={row} /> },
  {
    key: 'since',
    header: 'Since',
    cell: (row) => (row.startedOn === null ? <None words="Not given" /> : formatDay(row.startedOn)),
  },
];

export function PeopleTable<Row extends SharedPerson>({
  people,
  extra,
}: {
  people: readonly Row[];
  extra?: Column<Row>;
}) {
  const columns: readonly Column<Row>[] =
    extra === undefined ? peopleColumns : [...peopleColumns, extra];
  // Fixed once shared, so a row's place is its name.
  const places = new Map(people.map((person, index) => [person, String(index)]));
  return (
    <DataTable
      caption="Everybody in this profile"
      captionHidden
      columns={columns}
      rows={people}
      rowKey={(row) => places.get(row) ?? ''}
      empty="Nobody is listed."
    />
  );
}

export function BankList({ bank }: { bank: NonNullable<SharedContent['bank']> }) {
  if (bank.length === 0) return <p className="text-body text-muted">No account is listed.</p>;
  return (
    <SummaryList
      items={bank.map((account) => ({
        term: account.bankName,
        value: `${account.accountName}, ending ${account.lastFour}`,
      }))}
    />
  );
}

export function ExtraList({ extra }: { extra: NonNullable<SharedContent['extraDetails']> }) {
  if (extra.length === 0) return <p className="text-body text-muted">None is listed.</p>;
  return (
    <SummaryList
      items={extra.map(({ label, answer }) => ({ term: label, value: long(answer, label) }))}
    />
  );
}
