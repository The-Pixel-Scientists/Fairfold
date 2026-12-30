// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  Link,
  PageHeader,
  Panel,
  Select,
  Tag,
  useCan,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { openShare, shareStatuses } from '../contracts/index.ts';
import type { ShareStatus, ShareSummary } from '../contracts/index.ts';
import { loadShares } from './loaders.ts';
import { Gate, More } from './Page.tsx';
import { PASSPORT_PATH, sharePath } from './paths.ts';
import { naming, topField } from './problems.ts';
import { SectionNav } from './SectionNav.tsx';
import { usePages } from './usePages.ts';
import { formatDay, shareStatusWords } from './words.ts';

const columns: readonly Column<ShareSummary>[] = [
  {
    key: 'funder',
    header: 'Funder',
    rowHeader: true,
    cell: (row) => <Link to={sharePath(row.id)}>{row.funder}</Link>,
  },
  {
    key: 'purpose',
    header: 'What it is for',
    cell: (row) => (
      <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">{row.purpose}</span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => (
      <Tag tone={shareStatusWords[row.status].tone}>{shareStatusWords[row.status].label}</Tag>
    ),
  },
  { key: 'opened', header: 'Opened', cell: (row) => formatDay(row.openedAt) },
  {
    key: 'answered',
    header: 'Answered',
    cell: (row) =>
      row.decidedAt === null
        ? row.status === 'waiting'
          ? `By ${formatDay(row.closesOn)}`
          : 'Not answered'
        : formatDay(row.decidedAt),
  },
];

/** The box for a funder's code. Using it opens the request and sends nothing. */
function CodeForm() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const form = useSubmit(
    ['code'],
    naming(topField, async () => {
      const { id } = await call(openShare, { body: { code } });
      navigate(sharePath(id));
    }),
  );
  return (
    <Panel title="Enter a funder's code">
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-xl flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <FormField
          id="code"
          label="Code"
          hint="20 letters and numbers. It opens the request once. Nothing is shared until you have seen what goes and approved it."
          error={form.errorFor('code')}
        >
          <Input
            value={code}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            onChange={(event) => {
              setCode(event.currentTarget.value);
            }}
          />
        </FormField>
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Open the request
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function Page() {
  const manage = useCan('passport.profile.manage');
  const [status, setStatus] = useState<ShareStatus | null>(null);
  const { state, items, more, retry } = usePages(loadShares, status);
  return (
    <>
      <PageHeader
        title="Shares"
        description="What funders asked you for, and what you gave them. Each share is a fixed copy: changing your profile later never changes it."
        breadcrumbs={[{ label: 'Organisation Profile', to: PASSPORT_PATH }, { label: 'Shares' }]}
      >
        <SectionNav />
      </PageHeader>
      {manage && <CodeForm />}
      <FormField id="status" label="Status">
        <Select
          className="max-w-60"
          value={status ?? ''}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setStatus(shareStatuses.find((known) => known === value) ?? null);
          }}
        >
          <option value="">Every status</option>
          {shareStatuses.map((value) => (
            <option key={value} value={value}>
              {shareStatusWords[value].label}
            </option>
          ))}
        </Select>
      </FormField>
      <WhenLoaded state={state} label="Loading shares" retry={retry}>
        {() =>
          items.length === 0 && status === null ? (
            <EmptyState title="Nothing shared yet">
              <p>
                When a funder asks for your profile it gives you a code. Enter it above to see what
                it wants.
              </p>
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-4">
              <DataTable
                caption="Shares, newest first"
                captionHidden
                columns={columns}
                rows={items}
                rowKey={(row) => row.id}
                empty="None at this status."
              />
              {more !== null && (
                <More pending={more.pending} problem={more.problem} onMore={more.read} />
              )}
            </div>
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function SharesPage() {
  return (
    <Gate permission="passport.profile.read" title="Shares">
      <Page />
    </Gate>
  );
}
