// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One audit sample (#210): how far its audits have got at the top, then
// each grant picked, in the order drawn, with what its audit found. The
// rules, seed and method sit below, so anyone can draw the same grants
// again and see the choice was fair.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  DataTable,
  EmptyState,
  FormField,
  Link,
  PageHeader,
  Panel,
  SaidNotice,
  Select,
  Stats,
  Tag,
  Textarea,
  useCan,
  useLoad,
  WhenLoaded,
  useBaseCurrency,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { AUDIT_METHOD, auditOutcomes, recordAuditResult } from '../../contracts/index.ts';
import type { AuditOutcome, AuditPick, AuditSample } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';
import { grantPath } from '../finance/paths.ts';
import { useParam } from '../programme/Page.tsx';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { AUDITS_PATH, loadAuditSample, outcomeKeys, outcomeTones, rulesText } from './words.ts';

const orgName = (pick: AuditPick) =>
  pick.submission.organisation.name === ''
    ? 'Unnamed organisation'
    : pick.submission.organisation.name;

function RecordForm({
  sampleId,
  pick,
  onSaved,
  onCancel,
}: {
  sampleId: string;
  pick: AuditPick;
  onSaved: (sample: AuditSample) => void;
  onCancel: () => void;
}) {
  const [outcome, setOutcome] = useState<AuditOutcome>(pick.outcome);
  const [note, setNote] = useState(pick.note);
  const opened = useOpened({ updatedAt: pick.updatedAt ?? null });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const id = `audit-${pick.id}`;
  // The form opens above the list, away from the row's button, so the
  // keyboard goes to its first field and the page scrolls to it.
  useEffect(() => {
    document.getElementById(`${id}-outcome`)?.focus();
  }, [id]);
  return (
    <form
      className="flex flex-col gap-3 py-2"
      aria-label={`Audit of ${orgName(pick)}`}
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setProblem('');
        opened((options) =>
          call(
            recordAuditResult,
            {
              params: { sampleId, submissionId: pick.submission.id },
              body: { outcome, note },
            },
            options,
          ),
        )
          .then(onSaved)
          .catch((error: unknown) => {
            setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
            setBusy(false);
          });
      }}
    >
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <FormField id={`${id}-outcome`} label="Where the audit stands">
        <Select
          value={outcome}
          onChange={(event) => {
            setOutcome(event.currentTarget.value as AuditOutcome);
          }}
        >
          {outcomeKeys.map((key) => (
            <option key={key} value={key}>
              {auditOutcomes[key]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        id={`${id}-note`}
        label="Note"
        optional
        hint="What was checked and what was found."
      >
        <Textarea
          rows={3}
          maxLength={4000}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={busy}>
          Save the audit
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function SampleView({ initial }: { initial: AuditSample }) {
  const tenantDay = useTenantDay();
  const currency = useBaseCurrency();
  const canRecord = useCan('grants.decisions.record');
  const [sample, setSample] = useState(initial);
  const [editing, setEditing] = useState<string | null>(null);
  const editingPick = sample.grants.find((pick) => pick.id === editing) ?? null;
  const [said, setSaid] = useState('');
  /** The row's button to go back to once its form has closed. */
  const back = useRef<string | null>(null);
  useEffect(() => {
    if (editing !== null || back.current === null) return;
    document.getElementById(back.current)?.focus();
    back.current = null;
  }, [editing]);
  const close = (pick: AuditPick) => {
    back.current = `record-${pick.id}`;
    setEditing(null);
  };
  const columns: readonly Column<AuditPick>[] = [
    { key: 'position', header: 'Drawn', align: 'end', cell: (pick) => String(pick.position) },
    {
      key: 'organisation',
      header: 'Grant',
      rowHeader: true,
      cell: (pick) => (
        <span className="block min-w-40 whitespace-normal">
          <Link to={grantPath(pick.submission.id)}>{orgName(pick)}</Link>
          <span className="block text-sm text-muted">
            {pick.submission.programme.title}, {pick.submission.round.title}
          </span>
        </span>
      ),
    },
    {
      key: 'award',
      header: 'Award',
      align: 'end',
      cell: (pick) => pounds(pick.submission.awardMinor, pick.submission.currency),
    },
    {
      key: 'decided',
      header: 'Decided',
      cell: (pick) => formatDate(pick.submission.decidedOn),
    },
    {
      key: 'outcome',
      header: 'Audit',
      cell: (pick) => (
        <span className="block min-w-32 max-w-72 wrap-anywhere whitespace-normal">
          <Tag tone={outcomeTones[pick.outcome]}>{auditOutcomes[pick.outcome]}</Tag>
          {pick.note !== '' && <span className="mt-1 block text-sm">{pick.note}</span>}
          {pick.recordedAt !== null && (
            <span className="block text-sm text-muted">
              {pick.recordedBy?.name ?? 'A former member'}, {formatDate(tenantDay(pick.recordedAt))}
            </span>
          )}
        </span>
      ),
    },
    ...(canRecord
      ? [
          {
            key: 'record',
            header: 'Action',
            cell: (pick: AuditPick) => (
              <Button
                variant="secondary"
                id={`record-${pick.id}`}
                aria-label={`Record the audit of ${orgName(pick)}`}
                onClick={() => {
                  setSaid('');
                  setEditing(pick.id);
                }}
              >
                Record
              </Button>
            ),
          } satisfies Column<AuditPick>,
        ]
      : []),
  ];
  const left = sample.picked - sample.done;
  return (
    <div className="flex flex-col gap-6">
      <Stats
        label="The sample at a glance"
        items={[
          {
            label: 'Picked',
            value: String(sample.picked),
            detail: `From a pool of ${formatNumber(sample.population)}`,
          },
          {
            label: 'Audited',
            value: String(sample.done),
            detail: left === 0 ? 'Every audit is done' : `${String(left)} still to finish`,
          },
          {
            label: 'Issues',
            value: String(sample.issues),
            detail: 'Issues found or referred on',
          },
        ]}
      />
      {editingPick !== null && (
        <Panel title={`Audit of ${orgName(editingPick)}`}>
          <RecordForm
            key={editingPick.id}
            sampleId={sample.id}
            pick={editingPick}
            onSaved={(next) => {
              setSample(next);
              setSaid(`Audit of ${orgName(editingPick)} saved.`);
              close(editingPick);
            }}
            onCancel={() => {
              close(editingPick);
            }}
          />
        </Panel>
      )}
      <SaidNotice>{said}</SaidNotice>
      {sample.grants.length === 0 ? (
        <EmptyState title="No grants were picked" headingLevel="h2">
          <p>The pool was empty when this sample was drawn.</p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Grants picked, in the order drawn"
          columns={columns}
          rows={sample.grants}
          rowKey={(pick) => pick.id}
        />
      )}
      <Panel title="How the grants were picked">
        <dl className="grid gap-x-6 gap-y-3 text-body sm:grid-cols-[auto_1fr]">
          <dt className="font-semibold">Rules</dt>
          <dd>{rulesText(sample.rules, sample.programmeTitle, currency)}</dd>
          <dt className="font-semibold">Pool</dt>
          <dd>{formatNumber(sample.population)} grants made matched the rules when drawn</dd>
          <dt className="font-semibold">Asked for</dt>
          <dd>{sample.requested}</dd>
          <dt className="font-semibold">Seed</dt>
          <dd>
            <code className="font-mono break-all">{sample.seed}</code>
          </dd>
          <dt className="font-semibold">Method</dt>
          <dd>
            Each grant is ranked by the SHA-256 of the seed, a colon and the grant&apos;s id, and
            the lowest ranks are taken ({AUDIT_METHOD}). The same seed and rules draw the same
            grants.
          </dd>
          <dt className="font-semibold">Drawn by</dt>
          <dd>
            {sample.drawnBy.name ?? 'A former member'}, {formatDate(tenantDay(sample.drawnAt))}
          </dd>
        </dl>
      </Panel>
    </div>
  );
}

function Sample({ sampleId }: { sampleId: string }) {
  const { state, retry } = useLoad(loadAuditSample, sampleId);
  const title = state.status === 'ready' ? state.value.title : 'Audit sample';
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Audit samples', to: AUDITS_PATH }, { label: title }]}
        title={title}
      />
      <WhenLoaded state={state} label="Loading the audit sample" retry={retry}>
        {(sample) => <SampleView initial={sample} />}
      </WhenLoaded>
    </>
  );
}

/** One audit sample and the grants it picked. */
export default function AuditSamplePage() {
  const sampleId = useParam('sampleId');
  return (
    <ReadPage title="Audit sample">
      <Sample sampleId={sampleId} />
    </ReadPage>
  );
}
