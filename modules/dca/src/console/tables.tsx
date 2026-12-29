// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How purchases, contracts and help given show in a list, on their own
// pages and on a project's.

import { Link, None, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { contractStateLabels, purchaseStateLabels } from '../contracts/index.ts';
import type { ContractRow, PurchaseRow, Support } from '../contracts/index.ts';
import { contractPath, projectPath, purchasePath } from './paths.ts';
import { contractTones, formatDate, money, personName, purchaseTones, timeWords } from './words.ts';

/** The project a row is for, under its name. */
const For = ({ project }: { project: PurchaseRow['project'] }) => (
  <span className="block text-sm font-normal text-muted">
    For <Link to={projectPath(project.id)}>{project.name}</Link>
  </span>
);

/** `own` leaves out the project, on that project's page. */
export const purchaseColumns = (own = false): readonly Column<PurchaseRow>[] => [
  {
    key: 'title',
    header: 'Purchase',
    rowHeader: true,
    cell: (purchase) => (
      <span className="block min-w-48 wrap-anywhere whitespace-normal">
        <Link to={purchasePath(purchase.id)}>{purchase.title}</Link>
        <span className="block text-sm font-normal text-muted">{purchase.category.label}</span>
        {!own && <For project={purchase.project} />}
      </span>
    ),
  },
  {
    key: 'state',
    header: 'State',
    cell: (purchase) => (
      <Tag tone={purchaseTones[purchase.state]}>{purchaseStateLabels[purchase.state]}</Tag>
    ),
  },
  {
    key: 'quotes',
    header: 'Quotes',
    align: 'end',
    cell: (purchase) => `${String(purchase.quotes)} of ${String(purchase.quotesWanted)}`,
  },
  {
    key: 'supplier',
    header: 'Supplier',
    cell: (purchase) =>
      purchase.supplier === null ? (
        <None words="Not chosen" />
      ) : (
        <span className="block min-w-32 wrap-anywhere whitespace-normal">
          {purchase.supplier.name}
        </span>
      ),
  },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (purchase) =>
      purchase.amountMinor === null ? (
        <>
          {money(purchase.estimateMinor, purchase.currency)}
          <span className="block text-sm text-muted">Expected</span>
        </>
      ) : (
        money(purchase.amountMinor, purchase.currency)
      ),
  },
  {
    key: 'needed',
    header: 'Needed by',
    cell: (purchase) =>
      purchase.neededBy === null ? <None words="No date" /> : formatDate(purchase.neededBy),
  },
];

export const contractColumns = (own = false): readonly Column<ContractRow>[] => [
  {
    key: 'title',
    header: 'Contract',
    rowHeader: true,
    cell: (contract) => (
      <span className="block min-w-48 wrap-anywhere whitespace-normal">
        <Link to={contractPath(contract.id)}>{contract.title}</Link>
        <span className="block text-sm font-normal text-muted">
          {contract.reference}, with {contract.supplier.name}
        </span>
        {!own && <For project={contract.project} />}
      </span>
    ),
  },
  {
    key: 'state',
    header: 'State',
    cell: (contract) => (
      <Tag tone={contractTones[contract.state]}>{contractStateLabels[contract.state]}</Tag>
    ),
  },
  {
    key: 'ends',
    header: 'Last day',
    cell: (contract) =>
      contract.endsOn === null ? (
        <None words="No last day" />
      ) : (
        <>
          {formatDate(contract.endsOn)}
          {contract.noticeBy !== null && contract.state !== 'ended' && (
            <span className="block text-sm text-muted">
              Notice by {formatDate(contract.noticeBy)}
            </span>
          )}
        </>
      ),
  },
  {
    key: 'value',
    header: 'Worth',
    align: 'end',
    cell: (contract) => money(contract.valueMinor, contract.currency),
  },
  {
    key: 'paid',
    header: 'Paid',
    align: 'end',
    cell: (contract) => money(contract.paidMinor, contract.currency),
  },
  {
    key: 'next',
    header: 'Next payment',
    cell: ({ nextPayment, currency }) =>
      nextPayment === null ? (
        <None />
      ) : (
        <>
          {money(nextPayment.amountMinor, currency)}{' '}
          {nextPayment.late && <Tag tone="danger">Late</Tag>}
          <span className="block text-sm text-muted">{formatDate(nextPayment.dueOn)}</span>
        </>
      ),
  },
];

export const supportColumns = (own = false): readonly Column<Support>[] => [
  {
    key: 'on',
    header: 'Given',
    cell: (row) => (
      <>
        {formatDate(row.givenOn)}
        <span className="block text-sm text-muted">by {personName(row.givenBy)}</span>
      </>
    ),
  },
  {
    key: 'grantee',
    header: 'Grantee',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-40 wrap-anywhere whitespace-normal">
        {row.grantee.name}
        {row.grant !== null && (
          <span className="block text-sm font-normal text-muted">{row.grant.title}</span>
        )}
      </span>
    ),
  },
  {
    key: 'what',
    header: 'Help given',
    cell: (row) => (
      <span className="block min-w-56 wrap-anywhere whitespace-normal">
        <Tag tone="info">{row.kind.label}</Tag>
        <span className="mt-1 block whitespace-pre-line">{row.note}</span>
        {!own && row.project !== null && (
          <span className="mt-1 block text-sm text-muted">
            Part of <Link to={projectPath(row.project.id)}>{row.project.name}</Link>
          </span>
        )}
      </span>
    ),
  },
  {
    key: 'time',
    header: 'Time',
    align: 'end',
    cell: (row) => (row.minutes === null ? <None words="Not recorded" /> : timeWords(row.minutes)),
  },
];
