// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisations behind a figure on the relationships page, those never
// spoken to first and then the longest ago. The filters are in the address,
// as none of them is about a person.

import { call } from '@pixel-scientists/domain/api';
import {
  EmptyState,
  FormField,
  Link,
  PageHeader,
  Select,
  useNavigate,
  useSearch,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { listReachedOrganisations, reachQuerySchema, standings } from '../../contracts/index.ts';
import type { ReachedOrganisation, ReachQuery } from '../../contracts/index.ts';
import { Gate } from '../Gate.tsx';
import { usePaged } from '../paged.ts';
import { PagedTable } from '../PagedTable.tsx';
import { organisationPath, RELATIONSHIPS_PATH } from '../paths.ts';
import { formatDay, interactionWords } from '../words.ts';
import {
  linkedOptions,
  listSays,
  organisationsBehind,
  spokenOptions,
  standingOptions,
} from './words.ts';

const NO_QUERY: ReachQuery = {};

/** Read by the query as text, so a page is read again when a filter changes and not otherwise. */
async function load(key: string, cursor?: string) {
  const page = await call(listReachedOrganisations, {
    query: { ...(JSON.parse(key) as ReachQuery), ...(cursor !== undefined && { cursor }) },
  });
  return { items: page.organisations, nextCursor: page.nextCursor, total: page.total };
}

const columns: readonly Column<ReachedOrganisation>[] = [
  {
    key: 'name',
    header: 'Organisation',
    rowHeader: true,
    cell: ({ id, name }) => <Link to={organisationPath(id)}>{name}</Link>,
  },
  {
    key: 'standing',
    header: 'With you',
    cell: ({ standing }) => (standing === null ? 'Not known' : standings[standing].label),
  },
  {
    key: 'spoken',
    header: 'Last spoken to',
    cell: ({ lastSpoken }) =>
      lastSpoken === null ? (
        <span className="text-muted">No contact recorded</span>
      ) : (
        `${formatDay(lastSpoken.on)}, ${interactionWords[lastSpoken.kind].toLowerCase()}`
      ),
  },
  {
    key: 'linked',
    header: 'Linked to',
    cell: ({ linkedTo }) =>
      linkedTo.length === 0 ? (
        <span className="text-muted">None recorded</span>
      ) : (
        <span className="block min-w-40 whitespace-normal">
          {linkedTo.map(({ id, name }) => (
            <span key={id} className="block">
              <Link to={organisationPath(id)}>{name}</Link>
            </span>
          ))}
        </span>
      ),
  },
];

function Filters({ query }: { query: ReachQuery }) {
  const navigate = useNavigate();
  const filters = [
    { key: 'standing', label: 'With you', options: standingOptions },
    { key: 'spoken', label: 'Last spoken to', options: spokenOptions },
    { key: 'linked', label: 'Links', options: linkedOptions },
  ] as const;
  return (
    <div role="group" aria-label="Filters" className="flex flex-wrap gap-4 print:hidden">
      {filters.map(({ key, label, options }) => (
        <FormField key={key} id={`reached-${key}`} label={label} className="w-64">
          <Select
            value={query[key] ?? ''}
            onChange={(event) => {
              const next = { ...query, [key]: event.currentTarget.value || undefined };
              navigate(organisationsBehind(reachQuerySchema.parse(next)), { replace: true });
            }}
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FormField>
      ))}
    </div>
  );
}

function Reached() {
  const search = useSearch(reachQuerySchema);
  const query = search.success ? search.data : NO_QUERY;
  const paged = usePaged(load, JSON.stringify(query));
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Relationships', to: RELATIONSHIPS_PATH },
          { label: 'Organisations you know' },
        ]}
        title="Organisations you know"
        description={
          paged.total === undefined
            ? 'By when you last spoke to them.'
            : listSays(query, paged.total)
        }
      />
      <Filters query={query} />
      <PagedTable
        paged={paged}
        label="Loading the organisations"
        caption="Organisations, those spoken to least recently first"
        columns={columns}
        rowKey={({ id }) => id}
        empty={
          <EmptyState title="No organisation matches">
            <p>Change a filter to see more.</p>
          </EmptyState>
        }
      />
    </>
  );
}

export default function ReachedPage() {
  return (
    <Gate>
      <Reached />
    </Gate>
  );
}
