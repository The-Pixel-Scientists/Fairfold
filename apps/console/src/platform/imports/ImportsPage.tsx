// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bringing data in (ADR 0067): one page to start with a file of any kind a
// tool takes, see every past import and what it did, and keep the systems
// and saved matchings the next one can use.

import {
  dateFormatOf,
  formatNumber,
  importKinds,
  importRoutes,
  importStages,
  type ImportKind,
  type ImportList,
  type ImportStage,
  type ImportSummary,
} from '@pixel-scientists/domain/platform';
import {
  AccessAdvice,
  asProblem,
  Button,
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Panel,
  Tag,
  useCan,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { SettingsLayout, WhenLoaded } from '../settings/SettingsFrame.tsx';
import { useLoad } from '../settings/useLoad.ts';
import { Matchings } from './Matchings.tsx';
import { importPath, startPath } from './paths.ts';
import { Systems } from './Systems.tsx';

const load = (cursor?: string) =>
  callApi(importRoutes.listImports, { query: cursor === undefined ? {} : { cursor } });

/** What each kind of file holds, in the order to bring them in: each finds the ones before it. */
const kindHints: Record<ImportKind, string> = {
  organisations: 'One row for each organisation, with its address and numbers.',
  people: 'One row for each person, with an email address.',
  applications: 'One row for each application, with its outcome and any award.',
  payments: 'One row for each payment, naming the application it paid.',
};

const stageTones: Record<ImportStage, TagTone> = {
  checking: 'info',
  ready: 'warning',
  part_done: 'warning',
  nothing: 'neutral',
  done: 'success',
  failed: 'danger',
};

function Start({ kinds }: { kinds: readonly ImportKind[] }) {
  return (
    <Panel title="Start with a file">
      <div className="flex flex-col gap-4">
        <p className="max-w-prose text-body text-muted">
          Export a CSV file from the system you use today. You match its columns, then see what
          every row would do before anything is saved. Bring in organisations first, since the other
          files look for them.
        </p>
        {kinds.length === 0 ? (
          <p className="text-body">
            Your roles do not let you bring in any kind of file. Ask an administrator for the
            permission to import records or to load grants history.
          </p>
        ) : (
          <ul role="list" className="grid gap-3 sm:grid-cols-2">
            {kinds.map((kind) => (
              <li key={kind} className="flex flex-col gap-1 rounded-md border border-divider p-4">
                <Link to={startPath(kind)} className="min-h-target text-body font-medium">
                  {importKinds[kind].label}
                </Link>
                <p className="text-body text-muted">{kindHints[kind]}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

function PastImports({ first }: { first: ImportList }) {
  const zone = useTenantTimeZone();
  const [rows, setRows] = useState<readonly ImportSummary[]>(first.imports);
  const [next, setNext] = useState(first.nextCursor);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function more(cursor: string) {
    if (loading) return;
    setLoading(true);
    setProblem(null);
    try {
      const page = await load(cursor);
      setRows((now) => [...now, ...page.imports]);
      setNext(page.nextCursor);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'The next imports could not be read. Try again.');
    } finally {
      setLoading(false);
    }
  }

  const started = dateFormatOf({ dateStyle: 'medium', timeStyle: 'short', timeZone: zone });
  const number = (key: 'rows' | 'added' | 'changed' | 'refused', header: string) =>
    ({
      key,
      header,
      align: 'end',
      cell: (row: ImportSummary) => formatNumber(row[key]),
    }) as const;
  const columns: readonly Column<ImportSummary>[] = [
    {
      key: 'import',
      header: 'Import',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-48 whitespace-normal">
          {first.kinds.includes(row.kind) ? (
            <Link to={importPath(row.kind, row.id)}>
              {row.title ?? importKinds[row.kind].label}
            </Link>
          ) : (
            (row.title ?? importKinds[row.kind].label)
          )}
          <span className="block text-sm text-muted">
            {row.title !== null && `${importKinds[row.kind].label}, `}
            {started.format(new Date(row.startedAt))}
            {row.startedBy !== null && ` by ${row.startedBy}`}
          </span>
        </span>
      ),
    },
    { key: 'source', header: 'System', cell: (row) => row.source ?? 'Not named' },
    {
      key: 'stage',
      header: 'State',
      cell: (row) => <Tag tone={stageTones[row.stage]}>{importStages[row.stage]}</Tag>,
    },
    number('rows', 'Rows'),
    number('added', 'Added'),
    number('changed', 'Changed'),
    number('refused', 'Refused'),
  ];
  return (
    <Panel title="Past imports">
      <div className="flex flex-col gap-3">
        <DataTable
          caption="Every import, newest first"
          captionHidden
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          empty={<p className="text-body text-muted">Nothing has been brought in yet.</p>}
        />
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
        {next !== null && (
          <div>
            <Button aria-disabled={loading || undefined} onClick={() => void more(next)}>
              Show more imports
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

function Imports({ first }: { first: ImportList }) {
  const [sources, setSources] = useState(first.sources);
  const [matchings, setMatchings] = useState(first.matchings);
  return (
    <>
      <Start kinds={first.kinds} />
      <PastImports first={first} />
      <Systems
        sources={sources}
        onChange={(next) => {
          setSources(next);
          // A renamed system is renamed wherever a matching names it.
          setMatchings((now) =>
            now.map((matching) => {
              const source = next.find(({ id }) => id === matching.source?.id);
              return source === undefined
                ? matching
                : { ...matching, source: { id: source.id, name: source.name } };
            }),
          );
        }}
      />
      <Matchings
        matchings={matchings}
        kinds={first.kinds}
        onChange={(next) => {
          setMatchings(next);
          // A system that only the removed matching named can be removed now.
          load().then(
            (page) => {
              setSources(page.sources);
            },
            () => undefined,
          );
        }}
      />
    </>
  );
}

function Loader() {
  const { state, retry } = useLoad(load);
  return (
    <WhenLoaded state={state} label="Loading imports" retry={retry}>
      {(first) => <Imports first={first} />}
    </WhenLoaded>
  );
}

/** Bringing data in from another system, for a member who may. */
export default function ImportsPage() {
  const allowed = useCan('platform.imports.use');
  const settings = useCan('platform.settings.manage');
  const page = (
    <>
      <PageHeader
        title="Bring data in"
        description="Records from the systems you use today, or used before. Run the same export again later and the records already here are updated."
      />
      {allowed ? (
        <Loader />
      ) : (
        <EmptyState title="You cannot bring data in">
          <AccessAdvice>Ask an administrator at your funder to give you access.</AccessAdvice>
        </EmptyState>
      )}
    </>
  );
  return settings ? (
    <SettingsLayout wide>{page}</SettingsLayout>
  ) : (
    <div className="flex flex-col gap-stack">{page}</div>
  );
}
