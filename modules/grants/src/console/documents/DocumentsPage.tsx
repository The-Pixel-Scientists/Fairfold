// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Documents (#213): the hosts the funder's document links may point to, and
// every import of files from its earlier system, with how far each has got
// and a way to start another. Each import opens on its own page, where the
// manifest and the files are sent.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Link,
  Meter,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  Stats,
  Textarea,
  useLoad,
  useNavigate,
  WhenLoaded,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  MAX_DOCUMENT_HOSTS,
  MAX_LISTED_HISTORIC_IMPORTS,
  setDocumentHosts,
  startHistoricImport,
} from '../../contracts/index.ts';
import type { HistoricImport, HistoricMatch, SavedDocumentHosts } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { DocumentsGuard } from './Guard.tsx';
import { historicImportPath, loadHistoricImports, loadHosts } from './words.ts';

const count = (value: number) => formatNumber(value);

const matchWords: Record<HistoricMatch, string> = {
  application: 'Grants',
  organisation: 'Organisations',
};

function StartImport({ onCancel }: { onCancel: () => void }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [matchOn, setMatchOn] = useState<HistoricMatch>('application');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (title.trim() === '') {
          setProblem('Name the import, such as Files from our old grants system.');
          return;
        }
        setBusy(true);
        setProblem('');
        call(startHistoricImport, { body: { title, matchOn } })
          .then((started) => {
            navigate(historicImportPath(started.id));
          })
          .catch((error: unknown) => {
            setProblem(asProblem(error)?.detail ?? 'The import could not be started. Try again.');
            setBusy(false);
          });
      }}
    >
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <FormField id="import-title" label="Name of the import">
        <Input
          value={title}
          maxLength={200}
          onChange={(event) => {
            setTitle(event.currentTarget.value);
          }}
        />
      </FormField>
      <RadioGroup
        legend="What the files belong to"
        name="import-match"
        value={matchOn}
        onValueChange={(value) => {
          setMatchOn(value as HistoricMatch);
        }}
        options={[
          {
            value: 'application',
            label: 'Grants',
            hint: "The manifest's reference is a grant's Fairfold id or its reference in your earlier system.",
          },
          {
            value: 'organisation',
            label: 'Organisations',
            hint: "The manifest's reference is an organisation's Fairfold id or an identifier such as GB-CHC-1234567.",
          },
        ]}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={busy}>
          Start the import
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function ImportsTable({ imports }: { imports: readonly HistoricImport[] }) {
  const tenantDay = useTenantDay();
  const columns: readonly Column<HistoricImport>[] = [
    {
      key: 'title',
      header: 'Import',
      rowHeader: true,
      cell: (item) => (
        <span className="block min-w-40 whitespace-normal">
          <Link to={historicImportPath(item.id)}>{item.title}</Link>
          <span className="block text-sm text-muted">
            {matchWords[item.matchOn]}, started {formatDate(tenantDay(item.createdAt))}
            {item.createdBy.name !== null && ` by ${item.createdBy.name}`}
          </span>
        </span>
      ),
    },
    { key: 'rows', header: 'Rows', align: 'end', cell: (item) => count(item.rows) },
    {
      key: 'stored',
      header: 'Stored',
      cell: (item) => {
        const matched = item.rows - item.counts.unmatched;
        return (
          <div className="min-w-40">
            <Meter
              label={`Files stored in ${item.title}`}
              value={item.counts.stored}
              max={Math.max(matched, 1)}
              valueText={`${count(item.counts.stored)} of ${count(matched)}`}
              tone={matched > 0 && item.counts.stored === matched ? 'success' : 'accent'}
            />
          </div>
        );
      },
    },
    {
      key: 'refused',
      header: 'Refused',
      align: 'end',
      cell: (item) => count(item.counts.refused),
    },
    {
      key: 'unmatched',
      header: 'Not matched',
      align: 'end',
      cell: (item) => count(item.counts.unmatched),
    },
  ];
  if (imports.length === 0) {
    return (
      <EmptyState title="No imports yet" headingLevel="h3">
        <p>
          Bring files from your earlier system across in any number: start an import, send its
          manifest, then choose the files. You can stop and carry on later.
        </p>
      </EmptyState>
    );
  }
  return (
    <DataTable
      caption="Historic file imports, one row for each import"
      captionHidden
      columns={columns}
      rows={imports}
      rowKey={(item) => item.id}
    />
  );
}

function HostsForm({ hosts, updatedAt }: SavedDocumentHosts) {
  const opened = useOpened({ updatedAt: updatedAt ?? null });
  const [text, setText] = useState(hosts.join('\n'));
  const [saved, setSaved] = useState<readonly string[]>(hosts);
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const list = text
          .split(/[\s,]+/)
          .map((host) => host.trim().toLowerCase())
          .filter((host) => host !== '');
        setProblem('');
        setStatus('');
        opened((options) => call(setDocumentHosts, { body: { hosts: list } }, options))
          .then((next) => {
            setSaved(next.hosts);
            setText(next.hosts.join('\n'));
            setStatus(
              next.hosts.length === 0
                ? 'Saved. Links may point to any https address.'
                : `Saved. Links may point to ${next.hosts.join(', ')}.`,
            );
          })
          .catch((error: unknown) => {
            const found = asProblem(error);
            setProblem(
              found?.errors[0]?.message ?? found?.detail ?? 'The hosts could not be saved.',
            );
          });
      }}
    >
      <FormField
        id="document-hosts"
        label="Hosts links may point to"
        hint={`One per line, such as contoso.sharepoint.com. Subdomains are included. Leave empty to take any https address. Up to ${String(MAX_DOCUMENT_HOSTS)}.`}
        error={problem === '' ? undefined : problem}
      >
        <Textarea
          rows={4}
          value={text}
          onChange={(event) => {
            setText(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit">Save the hosts</Button>
        <p role="status" className="text-sm text-muted">
          {status !== '' ? status : saved.length === 0 ? 'Any https address is taken now.' : ''}
        </p>
      </div>
    </form>
  );
}

function Documents() {
  const [starting, setStarting] = useState(false);
  const imports = useLoad(loadHistoricImports);
  const hosts = useLoad(loadHosts);
  const totals =
    imports.state.status === 'ready'
      ? imports.state.value.imports.reduce(
          (sum, item) => ({
            rows: sum.rows + item.rows,
            stored: sum.stored + item.counts.stored,
            waiting: sum.waiting + item.counts.waiting,
            refused: sum.refused + item.counts.refused,
          }),
          { rows: 0, stored: 0, waiting: 0, refused: 0 },
        )
      : null;
  return (
    <>
      <PageHeader
        title="Documents"
        description="Where your document links may point, and files brought across from your earlier system against grants and organisations."
        actions={
          starting ? undefined : (
            <Button
              variant="primary"
              onClick={() => {
                setStarting(true);
              }}
            >
              Start an import
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-6">
        {imports.state.status === 'ready' && imports.state.value.truncated === true && (
          <Notice tone="warning" title="The list of imports is cut short">
            Only the {count(MAX_LISTED_HISTORIC_IMPORTS)} newest imports are listed, and the figures
            here count only those.
          </Notice>
        )}
        {totals !== null && totals.rows > 0 && (
          <Stats
            label="Historic files"
            items={[
              { label: 'Files stored', value: count(totals.stored) },
              {
                label: 'Waiting for their file',
                value: count(totals.waiting),
                detail: totals.waiting > 0 ? 'Open an import to send them' : undefined,
              },
              { label: 'Refused', value: count(totals.refused) },
            ]}
          />
        )}
        {starting && (
          <Panel title="Start an import">
            <StartImport
              onCancel={() => {
                setStarting(false);
              }}
            />
          </Panel>
        )}
        <Panel title="Historic file imports">
          <WhenLoaded state={imports.state} label="Loading the imports" retry={imports.retry}>
            {({ imports: list }) => <ImportsTable imports={list} />}
          </WhenLoaded>
        </Panel>
        <Panel title="Document stores">
          <WhenLoaded state={hosts.state} label="Loading the hosts" retry={hosts.retry}>
            {(list) => <HostsForm {...list} />}
          </WhenLoaded>
        </Panel>
      </div>
    </>
  );
}

/** Document hosts and historic file imports, for a member who may manage documents. */
export default function DocumentsPage() {
  return (
    <DocumentsGuard title="Documents">
      <Documents />
    </DocumentsGuard>
  );
}
