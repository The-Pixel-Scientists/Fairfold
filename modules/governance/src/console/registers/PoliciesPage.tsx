// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every policy for those who keep them (#394): what needs doing, which
// version is in force, when it is next reviewed and how many have read it.

import {
  Button,
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Stats,
  Tag,
  useLoad,
  useNavigate,
  useSearch,
  WhenLoaded,
  ClearList,
  useAnnounceFound,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { policyNeeds, policyQuerySchema } from '../../contracts/index.ts';
import type {
  PolicyList,
  PolicyQuery,
  PolicyRow,
  RegisterChoices,
  RegisterSettings,
} from '../../contracts/index.ts';
import { Gate, None } from '../Page.tsx';
import { addressOf, GOVERNANCE_PATH, POLICIES_PATH, policyPath } from '../paths.ts';
import { SectionNav } from '../SectionNav.tsx';
import { formatDay } from '../words.ts';
import { loadPolicies, loadPolicyChoices, loadSettings } from './loaders.ts';
import { Filters, Needs, Pager, plural } from './parts.tsx';
import { PolicyDialog } from './PolicyForms.tsx';

export function PolicyState({ row }: { row: PolicyRow }) {
  if (row.retiredOn !== null) return <Tag tone="neutral">Retired</Tag>;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {row.inForce === null ? (
        <Tag tone="danger">None in force</Tag>
      ) : (
        <Tag tone="success">Version {row.inForce.number}</Tag>
      )}
      {row.coming !== null && (
        <Tag tone="info">
          Version {row.coming.number} from {formatDay(row.coming.effectiveOn)}
        </Tag>
      )}
      {row.draft !== null && <Tag tone="warning">Draft {row.draft}</Tag>}
    </span>
  );
}

/** How many have read it, as words and a bar. */
export function ReadBy({ read, asked }: { read: number; asked: number }) {
  if (asked === 0) return <span className="text-muted">Nobody is asked to</span>;
  return (
    <span className="flex min-w-32 flex-col gap-1">
      <span>
        {read} of {asked}
      </span>
      <span
        aria-hidden="true"
        className="forced-outline block h-1.5 overflow-hidden rounded-full bg-divider"
      >
        <span
          className="forced-mark block h-full rounded-full bg-success"
          style={{ width: `${String(Math.round((read / asked) * 100))}%` }}
        />
      </span>
    </span>
  );
}

const columns: readonly Column<PolicyRow>[] = [
  {
    key: 'policy',
    header: 'Policy',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
        <Link to={policyPath(row.id)}>{row.title}</Link>
        <span className="block text-sm font-normal text-muted">{row.category}</span>
      </span>
    ),
  },
  { key: 'state', header: 'Version', cell: (row) => <PolicyState row={row} /> },
  { key: 'read', header: 'Read by', cell: (row) => <ReadBy read={row.read} asked={row.asked} /> },
  {
    key: 'owner',
    header: 'Owner',
    cell: (row) => row.owner?.name ?? <span className="text-muted">Nobody</span>,
  },
  {
    key: 'review',
    header: 'Next review',
    cell: (row) =>
      row.nextReviewOn === null ? (
        <None />
      ) : (
        <span className="flex flex-wrap items-baseline gap-2">
          {formatDay(row.nextReviewOn)}
          {row.reviewDue && <Tag tone="warning">Due</Tag>}
        </span>
      ),
  },
];

function Register({ list, query }: { list: PolicyList; query: PolicyQuery }) {
  const navigate = useNavigate();
  const { figures } = list;
  const href = (change: PolicyQuery) => addressOf(POLICIES_PATH, change);
  return (
    <>
      <Stats
        label="Policies at a glance"
        items={[
          {
            label: 'Policies',
            value: figures.current,
            detail: figures.retired === 0 ? 'None retired' : `${String(figures.retired)} retired`,
          },
          {
            label: 'Read',
            value:
              figures.asked === 0
                ? 'None asked'
                : `${String(Math.floor((figures.read / figures.asked) * 100))}%`,
            detail:
              figures.asked === 0
                ? undefined
                : `${String(figures.read)} of ${plural(figures.asked, 'reading')} asked for`,
          },
          { label: 'Reviews due', value: figures.review, detail: 'Within 60 days, or overdue' },
          { label: 'Drafts to approve', value: figures.draft },
        ]}
      />
      <Needs
        items={[
          {
            key: 'review',
            count: figures.review,
            title: `${plural(figures.review, 'review')} due`,
            detail: 'Read it through, then write a new version or move the date on.',
            to: href({ need: 'review' }),
          },
          {
            key: 'draft',
            count: figures.draft,
            title: `${plural(figures.draft, 'draft')} to approve`,
            detail: 'Take each to the group that approves it, then record what they decided.',
            to: href({ need: 'draft' }),
            tone: 'info',
          },
          {
            key: 'none_in_force',
            count: figures.noneInForce,
            title: `${plural(figures.noneInForce, 'policy', 'policies')} with no version in force`,
            detail: 'People cannot read these until a version is approved.',
            to: href({ need: 'none_in_force' }),
          },
          {
            key: 'unread',
            count: figures.unread,
            title: `${plural(figures.unread, 'policy', 'policies')} still to be read by someone`,
            detail: "Open one to see who has not said they've read it.",
            to: href({ need: 'unread' }),
            tone: 'info',
          },
        ]}
      />
      <section aria-labelledby="policy-list" className="flex flex-col gap-4">
        <h2 id="policy-list" className="text-lg font-semibold tracking-tight text-ink">
          {query.state === 'retired' ? 'Retired policies' : 'Every policy'}
        </h2>
        <Filters
          path={POLICIES_PATH}
          query={query}
          searchLabel="Search policies"
          choices={[
            {
              key: 'state',
              label: 'Show',
              all: 'Current policies',
              options: [['retired', 'Retired policies']],
            },
            {
              key: 'category',
              label: 'Category',
              all: 'Every category',
              options: list.categories.map((word) => [word, word] as const),
            },
            {
              key: 'need',
              label: 'Needs doing',
              all: 'Anything or nothing',
              options: Object.entries(policyNeeds),
            },
          ]}
        />
        {list.policies.length === 0 ? (
          <EmptyState title="No policies match" headingLevel="h3">
            <ClearList
              search
              onClear={() => {
                navigate(POLICIES_PATH);
              }}
            />
          </EmptyState>
        ) : (
          <>
            <p className="text-body text-muted">{plural(list.total, 'policy', 'policies')}</p>
            <DataTable
              caption="Policies, by title"
              captionHidden
              columns={columns}
              rows={list.policies}
              rowKey={(row) => row.id}
            />
            <Pager path={POLICIES_PATH} query={query} list={list} what="policies" />
          </>
        )}
      </section>
    </>
  );
}

function Policies() {
  const search = useSearch(policyQuerySchema);
  const query = search.success ? search.data : {};
  const { state, retry } = useLoad(loadPolicies, new URLSearchParams(query).toString());
  const found = state.status === 'ready' ? state.value : null;
  useAnnounceFound(
    found,
    JSON.stringify({ ...query, page: undefined }),
    found &&
      (found.policies.length === 0
        ? 'No policies match'
        : plural(found.total, 'policy', 'policies')),
  );
  const navigate = useNavigate();
  const [adding, setAdding] = useState<{
    choices: RegisterChoices;
    settings: RegisterSettings;
  } | null>(null);
  const [problem, setProblem] = useState('');
  const start = () => {
    setProblem('');
    Promise.all([loadPolicyChoices(), loadSettings()]).then(
      ([choices, settings]) => {
        setAdding({ choices, settings });
      },
      () => {
        setProblem('The form did not open. Check your connection and try again.');
      },
    );
  };
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Governance', to: GOVERNANCE_PATH }, { label: 'Policies' }]}
        title="Policies"
        description="Every policy with its versions, who approved it, when it is next reviewed and who has read it."
        actions={
          <Button variant="primary" onClick={start}>
            Add a policy
          </Button>
        }
      >
        <SectionNav />
      </PageHeader>
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
      <WhenLoaded state={state} label="Loading the policies" retry={retry}>
        {(list) =>
          list.figures.current + list.figures.retired === 0 ? (
            <EmptyState title="No policies yet">
              <p>
                Add the ones you already have, such as safeguarding, reserves and conflicts of
                interest. You can write each one here or upload the file.
              </p>
            </EmptyState>
          ) : (
            <Register list={list} query={query} />
          )
        }
      </WhenLoaded>
      {adding !== null && (
        <PolicyDialog
          {...adding}
          onClose={() => {
            setAdding(null);
          }}
          onSaved={(policy) => {
            navigate(policyPath(policy.id));
          }}
        />
      )}
    </>
  );
}

export default function PoliciesPage() {
  return (
    <Gate permission="governance.policies.manage" title="Policies">
      <Policies />
    </Gate>
  );
}
