// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Warehouse feeds (#214): the funder's own BigQuery dataset or PostgreSQL
// database, kept up to date on a schedule. Each feed shows where it sends,
// how often, and how its last run went in words; its run history is one
// click away. Setting up, changing and archiving ask the person to confirm
// it is them first. A key or password is typed once and never shown again.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  formatNumber,
  LANGUAGE,
  messageForIssue,
  modules,
} from '@pixel-scientists/domain/platform';
import {
  archiveWarehouseFeed,
  changeFeedSchema,
  changeWarehouseFeed,
  createFeedSchema,
  createWarehouseFeed,
  feedProblemMessages,
  listWarehouseFeedRuns,
  listWarehouseFeeds,
  runWarehouseFeed,
  type FeedKind,
  type FeedRun,
  type FeedSchedule,
  type WarehouseFeed,
  type WarehouseFeeds,
} from '@pixel-scientists/domain/warehouse';
import {
  asProblem,
  Button,
  Checkbox,
  type Column,
  DataTable,
  Dialog,
  Disclosure,
  ErrorSummary,
  FormField,
  formText,
  Input,
  Notice,
  Panel,
  RadioGroup,
  Select,
  Tag,
  Textarea,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { formatWhen } from '../audit-log/words.ts';
import { useStepUp } from '../team/useStepUp.tsx';

const GUIDE_URL =
  'https://github.com/The-Pixel-Scientists/Fairfold/blob/main/docs/self-hosting/warehouse-snapshot.md#feeds';

export const loadFeeds = () => callApi(listWarehouseFeeds, {});
const loadRuns = (feedId: string) => callApi(listWarehouseFeedRuns, { params: { feedId } });

const scheduleWords: Readonly<Record<FeedSchedule, string>> = {
  changes: 'Soon after a change',
  hourly: 'Every hour',
  daily: 'Once a day',
  paused: 'Paused',
};

const kindWords: Readonly<Record<FeedKind, string>> = {
  bigquery: 'BigQuery',
  postgres: 'PostgreSQL',
};

/** Where a feed sends, in one line. */
export function destination(feed: Pick<WarehouseFeed, 'kind' | 'target'>): string {
  const target = feed.target as Record<string, unknown>;
  if (feed.kind === 'bigquery') return `${String(target['project'])}.${String(target['dataset'])}`;
  return `${String(target['host'])}:${String(target['port'])}/${String(target['database'])}, schema ${String(target['schema'])}`;
}

/** How a run went, in words. */
export function runWords(run: FeedRun): string {
  if (run.status === 'waiting') return 'Waiting to send';
  if (run.status === 'failed') return feedProblemMessages[run.problem ?? 'internal'];
  if (run.rows === 0) return 'Nothing had changed';
  const rows = `${formatNumber(run.rows ?? 0)} ${run.rows === 1 ? 'row' : 'rows'}`;
  return run.whole === true ? `Sent everything: ${rows}` : `Sent ${rows} that changed`;
}

const reasonWords: Readonly<Record<FeedRun['reason'], string>> = {
  schedule: 'Schedule',
  manual: 'Sent by hand',
  changes: 'Something changed',
};

/** Which tools a run read again, or null for one that read none it can tell of. */
export function readWords(run: FeedRun): string | null {
  if (run.read === null) return null;
  if (run.read.all) return 'Checked every tool';
  const names = run.read.tools.map((id) => modules[id].label);
  return names.length === 0
    ? 'No tool had changed'
    : `Checked ${new Intl.ListFormat(LANGUAGE).format(names)}`;
}

const runTone = (run: FeedRun) =>
  run.status === 'failed' ? 'danger' : run.status === 'waiting' ? 'info' : 'success';
const runLabel = (run: FeedRun) =>
  run.status === 'failed' ? 'Failed' : run.status === 'waiting' ? 'Waiting' : 'Sent';

const runColumns: readonly Column<FeedRun>[] = [
  {
    key: 'when',
    header: 'Asked for',
    rowHeader: true,
    cell: (run) => formatWhen(run.requestedAt),
  },
  {
    key: 'why',
    header: 'Why',
    cell: (run) => reasonWords[run.reason],
  },
  {
    key: 'result',
    header: 'Result',
    cell: (run) => (
      <span className="flex max-w-prose min-w-64 flex-col items-start gap-1 whitespace-normal">
        <Tag tone={runTone(run)}>{runLabel(run)}</Tag>
        <span>{runWords(run)}</span>
        {readWords(run) !== null && <span className="text-sm text-muted">{readWords(run)}</span>}
      </span>
    ),
  },
];

function RunHistory({ feedId }: { feedId: string }) {
  const { state, retry } = useLoad(loadRuns, feedId);
  return (
    <WhenLoaded state={state} label="Loading runs" retry={retry}>
      {({ runs }) =>
        runs.length === 0 ? (
          <p className="text-body text-muted">No runs yet.</p>
        ) : (
          <DataTable
            caption="Runs, newest first"
            columns={runColumns}
            rows={runs}
            rowKey={(run) => run.id}
          />
        )
      }
    </WhenLoaded>
  );
}

const fieldNames = [
  'name',
  'target.project',
  'target.dataset',
  'credential.key',
  'target.host',
  'target.port',
  'target.database',
  'target.schema',
  'target.user',
  'credential.password',
  'schedule',
] as const;

/** Checks the form as the server will, so a slip is caught before anything is sent. */
type Issue = Parameters<typeof messageForIssue>[0] & { readonly path: readonly PropertyKey[] };
interface Checker<T> {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false; error: { issues: readonly Issue[] } };
}

function checked<T>(schema: Checker<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const errors = parsed.error.issues.map((issue) => ({
    field: `body.${issue.path.map(String).join('.')}`,
    message: messageForIssue(issue),
  }));
  throw new ProblemError(400, errors[0]?.message ?? 'Check the form.', { errors });
}

/** Runs a save from the copy its form was opened with. */
export type Opened = ReturnType<typeof useOpened>;

interface FeedFormProps {
  feed: WarehouseFeed | null;
  server: WarehouseFeeds['server'];
  save: (body: unknown, opened: Opened) => Promise<void>;
  onCancel: () => void;
}

function FeedForm({ feed, server, save, onCancel }: FeedFormProps) {
  const opened = useOpened(feed);
  const [kind, setKind] = useState<FeedKind>(feed?.kind ?? 'bigquery');
  const [credential, setCredential] = useState<string>(
    feed?.credential ?? (server.hostingIdentity ? 'hosting' : 'key'),
  );
  const [replace, setReplace] = useState(feed === null);
  const target = (feed?.target ?? {}) as Record<string, unknown>;
  const [tls, setTls] = useState(target['tls'] !== false);
  const text = (name: string) => (typeof target[name] === 'string' ? target[name] : '');

  const form = useSubmit(fieldNames, async (data) => {
    const value = (name: string) => formText(data, name);
    const credentialBody = !replace
      ? null
      : kind === 'postgres'
        ? { kind: 'password', password: value('credential.password') }
        : credential === 'hosting'
          ? { kind: 'hosting' }
          : { kind: 'key', key: value('credential.key') };
    const body = {
      name: value('name'),
      kind,
      target:
        kind === 'bigquery'
          ? { project: value('target.project'), dataset: value('target.dataset') }
          : {
              host: value('target.host'),
              port: /^\d+$/.test(value('target.port').trim()) ? Number(value('target.port')) : NaN,
              database: value('target.database'),
              schema: value('target.schema'),
              user: value('target.user'),
              tls,
            },
      credential: credentialBody,
      schedule: value('schedule'),
    };
    await save(
      feed === null ? checked(createFeedSchema, body) : checked(changeFeedSchema, body),
      opened,
    );
  });

  const keyNeeded = kind === 'bigquery' && credential === 'key';
  return (
    <form
      noValidate
      onSubmit={form.onSubmit}
      aria-label={feed === null ? 'Set up a feed' : `Change ${feed.name}`}
      className="flex max-w-2xl flex-col gap-4 rounded-lg border border-divider bg-surface p-gutter"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        label="Name"
        id="name"
        hint="So your team knows which feed this is, such as Finance warehouse."
        error={form.errorFor('name')}
      >
        <Input name="name" autoComplete="off" defaultValue={feed?.name ?? ''} />
      </FormField>
      {feed === null && (
        <RadioGroup
          legend="Where should it send?"
          name="kind"
          value={kind}
          onValueChange={(value) => {
            setKind(value as FeedKind);
            setCredential(
              value === 'postgres' ? 'password' : server.hostingIdentity ? 'hosting' : 'key',
            );
          }}
          options={[
            {
              value: 'bigquery',
              label: 'Google BigQuery',
              hint: 'A dataset you have made already.',
            },
            { value: 'postgres', label: 'PostgreSQL', hint: 'Version 14 or later.' },
          ]}
        />
      )}
      {kind === 'bigquery' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Project id" id="target.project" error={form.errorFor('target.project')}>
            <Input
              name="target.project"
              autoComplete="off"
              spellCheck={false}
              defaultValue={text('project')}
            />
          </FormField>
          <FormField label="Dataset" id="target.dataset" error={form.errorFor('target.dataset')}>
            <Input
              name="target.dataset"
              autoComplete="off"
              spellCheck={false}
              defaultValue={text('dataset')}
            />
          </FormField>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Host" id="target.host" error={form.errorFor('target.host')}>
            <Input
              name="target.host"
              autoComplete="off"
              spellCheck={false}
              defaultValue={text('host')}
            />
          </FormField>
          <FormField label="Port" id="target.port" error={form.errorFor('target.port')}>
            <Input
              name="target.port"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={typeof target['port'] === 'number' ? String(target['port']) : '5432'}
            />
          </FormField>
          <FormField label="Database" id="target.database" error={form.errorFor('target.database')}>
            <Input
              name="target.database"
              autoComplete="off"
              spellCheck={false}
              defaultValue={text('database')}
            />
          </FormField>
          <FormField
            label="Schema"
            id="target.schema"
            hint="Made for you if it is missing and the user may."
            error={form.errorFor('target.schema')}
          >
            <Input
              name="target.schema"
              autoComplete="off"
              spellCheck={false}
              defaultValue={text('schema') || 'fairfold'}
            />
          </FormField>
          <FormField label="User" id="target.user" error={form.errorFor('target.user')}>
            <Input
              name="target.user"
              autoComplete="off"
              spellCheck={false}
              defaultValue={text('user')}
            />
          </FormField>
          <div className="flex items-end">
            <Checkbox
              label="Connect with TLS, checking the certificate"
              checked={tls}
              onCheckedChange={setTls}
            />
          </div>
        </div>
      )}
      {feed !== null && (
        <Checkbox
          label={kind === 'postgres' ? 'Enter a new password' : 'Change how it signs in'}
          checked={replace}
          onCheckedChange={setReplace}
        />
      )}
      {replace && kind === 'bigquery' && (
        <RadioGroup
          legend="How should it sign in to BigQuery?"
          name="credential.kind"
          value={credential}
          onValueChange={setCredential}
          options={[
            ...(server.hostingIdentity
              ? [
                  {
                    value: 'hosting',
                    label: 'As this Fairfold server',
                    hint: 'No key to keep. Give the server’s service account BigQuery Data Editor on the dataset and Job User on the project.',
                  },
                ]
              : []),
            {
              value: 'key',
              label: 'With a service account key',
              hint: 'Give the account BigQuery Data Editor on the dataset and Job User on the project.',
            },
          ]}
        />
      )}
      {replace && keyNeeded && (
        <FormField
          label="Service account key"
          id="credential.key"
          hint="Paste the whole JSON key file. It is sealed when saved and never shown again."
          error={form.errorFor('credential.key')}
        >
          <Textarea name="credential.key" rows={5} spellCheck={false} autoComplete="off" />
        </FormField>
      )}
      {replace && kind === 'postgres' && (
        <FormField
          label="Password"
          id="credential.password"
          hint="Sealed when saved and never shown again."
          error={form.errorFor('credential.password')}
        >
          <Input name="credential.password" type="password" autoComplete="new-password" />
        </FormField>
      )}
      <FormField
        label="How often"
        id="schedule"
        hint="Soon after a change sends within about ten minutes, and only when a record has changed."
        error={form.errorFor('schedule')}
      >
        <Select name="schedule" defaultValue={feed?.schedule ?? 'daily'}>
          <option value="changes">{scheduleWords.changes}</option>
          <option value="hourly">{scheduleWords.hourly}</option>
          <option value="daily">{scheduleWords.daily}</option>
          <option value="paused">{scheduleWords.paused}</option>
        </Select>
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {feed === null ? 'Set up feed' : 'Save feed'}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function FeedCard({
  feed,
  onChange,
  onSend,
  onArchive,
}: {
  feed: WarehouseFeed;
  onChange: () => void;
  onSend: () => void;
  onArchive: () => void;
}) {
  const last = feed.lastRun;
  // The history is read when it is first opened, not for every feed on the page.
  const [historyOpen, setHistoryOpen] = useState(false);
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-divider p-gutter">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-body font-semibold break-words text-ink">{feed.name}</h3>
          <p className="text-sm break-all text-muted">
            {kindWords[feed.kind]}: {destination(feed)}
          </p>
        </div>
        <Tag tone={feed.archived ? 'neutral' : feed.schedule === 'paused' ? 'warning' : 'info'}>
          {feed.archived ? 'Archived' : scheduleWords[feed.schedule]}
        </Tag>
      </div>
      <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted">Last run</dt>
          <dd className="text-ink">
            {last === null ? 'Not run yet' : `${formatWhen(last.requestedAt)}: ${runWords(last)}`}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Last sent</dt>
          <dd className="text-ink">
            {feed.lastSent === null ? 'Never' : formatWhen(feed.lastSent)}
          </dd>
        </div>
      </dl>
      {last?.status === 'failed' && (
        <Notice tone="danger" title="The last run failed">
          {runWords(last)}
        </Notice>
      )}
      {!feed.archived && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            aria-disabled={last?.status === 'waiting' || undefined}
            onClick={onSend}
          >
            Send now<span className="sr-only"> to {feed.name}</span>
          </Button>
          <Button onClick={onChange}>
            Change<span className="sr-only"> {feed.name}</span>
          </Button>
          <Button variant="dangerOutline" onClick={onArchive}>
            Archive<span className="sr-only"> {feed.name}</span>
          </Button>
        </div>
      )}
      <Disclosure
        label={
          <>
            Run history<span className="sr-only"> for {feed.name}</span>
          </>
        }
        onToggle={(open) => {
          if (open) setHistoryOpen(true);
        }}
      >
        {historyOpen && <RunHistory feedId={feed.id} />}
      </Disclosure>
    </li>
  );
}

function Feeds({ initial, onArchived }: { initial: WarehouseFeeds; onArchived: () => void }) {
  const stepUp = useStepUp();
  const [feeds, setFeeds] = useState(initial.feeds);
  const [editing, setEditing] = useState<WarehouseFeed | 'new' | null>(null);
  const [archiving, setArchiving] = useState<WarehouseFeed | null>(null);
  const [said, setSaid] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const { server } = initial;

  const put = (feed: WarehouseFeed) => {
    setFeeds((current) =>
      current.some((item) => item.id === feed.id)
        ? current.map((item) => (item.id === feed.id ? feed : item))
        : [...current, feed],
    );
  };

  async function save(body: unknown, opened: Opened) {
    const target = editing;
    const saved = await stepUp.run(() =>
      target === 'new' || target === null
        ? callApi(createWarehouseFeed, { body: body as never })
        : opened((options) =>
            callApi(
              changeWarehouseFeed,
              { params: { feedId: target.id }, body: body as never },
              options,
            ),
          ),
    );
    if (saved === null) return;
    put(saved);
    setEditing(null);
    setSaid({ tone: 'success', text: `${saved.name} saved.` });
  }

  async function send(feed: WarehouseFeed) {
    try {
      const run = await callApi(runWarehouseFeed, { params: { feedId: feed.id } });
      put({ ...feed, lastRun: run });
      setSaid({
        tone: 'success',
        text: `${feed.name} will send in the next minute or two. Its run history shows how it went.`,
      });
    } catch (error) {
      setSaid({
        tone: 'danger',
        text: asProblem(error)?.detail ?? 'Something went wrong. Try again.',
      });
    }
  }

  async function archive(feed: WarehouseFeed) {
    try {
      const archived = await stepUp.run(() =>
        callApi(archiveWarehouseFeed, { params: { feedId: feed.id } }),
      );
      if (archived === null) return;
      put(archived);
      onArchived();
      setSaid({ tone: 'success', text: `${feed.name} archived. Its key or password is wiped.` });
    } catch (error) {
      setSaid({
        tone: 'danger',
        text: asProblem(error)?.detail ?? 'Something went wrong. Try again.',
      });
    }
  }

  const live = feeds.filter((feed) => !feed.archived);
  return (
    <Panel
      title="Warehouse feeds"
      actions={
        editing === null && (
          <Button
            onClick={() => {
              setSaid(null);
              setEditing('new');
            }}
          >
            Set up a feed
          </Button>
        )
      }
    >
      <p className="max-w-prose text-body text-ink">
        Keep your own BigQuery dataset or PostgreSQL database up to date, with the same tables as
        the snapshot and their full history. Each run sends only what changed since the last one
        that worked.{' '}
        <a href={GUIDE_URL} target="_blank" rel="noreferrer">
          How feeds work<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </p>
      {!server.credentials && (
        <Notice tone="warning" title="Keys and passwords cannot be kept yet">
          {server.hostingIdentity
            ? 'A BigQuery feed can sign in as this server. For a key or a PostgreSQL password, ask your Fairfold operator to set TPS_WAREHOUSE_SECRET.'
            : 'Ask your Fairfold operator to set TPS_WAREHOUSE_SECRET before you set up a feed.'}
        </Notice>
      )}
      <div role="status">
        {said?.tone === 'success' && <Notice tone="success" title={said.text} />}
      </div>
      {said?.tone === 'danger' && (
        <div role="alert">
          <Notice tone="danger" title="That did not work">
            {said.text}
          </Notice>
        </div>
      )}
      {editing !== null && (
        <FeedForm
          key={editing === 'new' ? 'new' : editing.id}
          feed={editing === 'new' ? null : editing}
          server={server}
          save={save}
          onCancel={() => {
            setEditing(null);
          }}
        />
      )}
      {live.length === 0 && editing === null && (
        <p className="text-body text-muted">
          No feeds yet. Set one up to stop downloading the snapshot by hand.
        </p>
      )}
      {feeds.length > 0 && (
        <ul className="flex flex-col gap-3">
          {feeds.map((feed) => (
            <FeedCard
              key={feed.id}
              feed={feed}
              onChange={() => {
                setSaid(null);
                setEditing(feed);
              }}
              onSend={() => {
                if (feed.lastRun?.status !== 'waiting') void send(feed);
              }}
              onArchive={() => {
                setArchiving(feed);
              }}
            />
          ))}
        </ul>
      )}
      <Dialog
        open={archiving !== null}
        onOpenChange={(open) => {
          if (!open) setArchiving(null);
        }}
        title={`Archive ${archiving?.name ?? 'this feed'}?`}
        description="It stops sending and its key or password is wiped. Any figures read through it come off your records. What it sent stays in your warehouse, and its run history stays here."
        actions={
          <>
            <Button
              variant="danger"
              onClick={() => {
                const feed = archiving;
                setArchiving(null);
                if (feed !== null) void archive(feed);
              }}
            >
              Archive feed
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setArchiving(null);
              }}
            >
              Keep feed
            </Button>
          </>
        }
      />
      {stepUp.dialog}
    </Panel>
  );
}

/** The funder's feeds to their own warehouse, for those who may set them up. */
export function FeedsSection({
  onArchived,
}: {
  /** Runs once a feed is archived, which archives what is read through it. */
  onArchived: () => void;
}) {
  const { state, retry } = useLoad(loadFeeds);
  return (
    <WhenLoaded state={state} label="Loading warehouse feeds" retry={retry}>
      {(initial) => <Feeds initial={initial} onArchived={onArchived} />}
    </WhenLoaded>
  );
}
