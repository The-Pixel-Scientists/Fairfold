// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  LinkButton,
  Notice,
  PageHeader,
  Panel,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import {
  fundraisingRefusals,
  paymentPlatformLabels,
  paymentSourceStatusLabels,
} from '../contracts/index.ts';
import type { PaymentSource } from '../contracts/index.ts';
import { loadServices } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import {
  FUNDRAISING_PATH,
  NEW_SERVICE_PATH,
  PAYMENT_FILE_PATH,
  PAYMENTS_PATH,
  servicePath,
} from './paths.ts';
import { when } from './payments/when.ts';
import { serviceTones } from './words.ts';

const TITLE = 'Payment services';

const columns: readonly Column<PaymentSource>[] = [
  {
    key: 'name',
    header: 'Name',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-40 whitespace-normal wrap-anywhere">
        <Link to={servicePath(row.id)}>{row.name}</Link>
        {row.practice && (
          <span className="block">
            <Tag tone="info">Practice payments</Tag>
          </span>
        )}
      </span>
    ),
  },
  { key: 'kind', header: 'Service', cell: (row) => paymentPlatformLabels[row.kind] },
  {
    key: 'status',
    header: 'Where it stands',
    cell: (row) => (
      <Tag tone={serviceTones[row.status]}>{paymentSourceStatusLabels[row.status]}</Tag>
    ),
  },
  { key: 'waiting', header: 'To check', align: 'end', cell: (row) => String(row.waiting) },
  { key: 'checked', header: 'Last read', cell: (row) => when(row.checkedAt) },
];

/** The accounts Fairfold reads payments from. */
export default function ServicesPage() {
  const { state, retry } = useLoad(loadServices, '');
  const canSet = useCan('fundraising.settings.manage');
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Fairfold reads what your own Stripe, PayPal or GoCardless account took, every night. It cannot take or move money, and it never sees a donor’s card or bank details."
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: TITLE },
        ]}
        actions={
          state.status === 'ready' &&
          canSet &&
          state.value.canKeepKeys && (
            <LinkButton to={NEW_SERVICE_PATH} variant="primary">
              Connect a service
            </LinkButton>
          )
        }
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading payment services" retry={retry}>
        {({ sources, canKeepKeys }) => (
          <>
            {!canKeepKeys && (
              <Notice tone="warning" title="No service can be connected yet">
                {fundraisingRefusals.sourceNoKeys}
              </Notice>
            )}
            {sources.length === 0 ? (
              <EmptyState
                title="No service is connected"
                action={
                  canGive && (
                    <LinkButton to={PAYMENT_FILE_PATH}>Take in a giving site’s file</LinkButton>
                  )
                }
              >
                Connect the account your donations are paid through, and payments show up here for
                you to check. JustGiving and Enthuse have no connection to offer, so their gifts
                come in from a file.
              </EmptyState>
            ) : (
              <Panel title="Connected">
                <DataTable
                  caption="Payment services, those in use first"
                  captionHidden
                  columns={columns}
                  rows={sources}
                  rowKey={(row) => row.id}
                />
              </Panel>
            )}
          </>
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
