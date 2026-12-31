// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One policy for those who keep it: the version in force, the draft of the
// next, everyone asked to read it, and every version before.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  LongText,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  SummaryList,
  Tag,
  useLoad,
  WhenLoaded,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { discardPolicyDraft, getPolicyHistory, retirePolicy } from '../../contracts/index.ts';
import type {
  Named,
  Policy,
  PolicyVersion,
  RegisterChoices,
  RegisterSettings,
} from '../../contracts/index.ts';
import { Gate, LinkButton, RemoveDialog, useParam } from '../Page.tsx';
import { draftPath, GOVERNANCE_PATH, POLICIES_PATH } from '../paths.ts';
import { formatDay, personWords } from '../words.ts';
import { versionFileHref } from './files.ts';
import { loadPolicy, loadPolicyChoices, loadPolicyDecisions, loadSettings } from './loaders.ts';
import { PolicyState } from './PoliciesPage.tsx';
import { ApproveDialog, PolicyDialog } from './PolicyForms.tsx';
import { sizeText } from './words.ts';

type Reader = Policy['readers'][number];

/** The day a policy was read, where the organisation is. */
function ReadOn({ at }: { at: string }) {
  const tenantDay = useTenantDay();
  return <>{formatDay(tenantDay(at))}</>;
}

const readerColumns: readonly Column<Reader>[] = [
  { key: 'name', header: 'Name', rowHeader: true, cell: (row) => personWords(row.name) },
  { key: 'who', header: 'As', cell: (row) => (row.trustee ? 'Trustee' : 'Team') },
  {
    key: 'read',
    header: 'Read',
    cell: (row) =>
      row.readAt === null ? <Tag tone="warning">Not yet</Tag> : <ReadOn at={row.readAt} />,
  },
];

/** What a version says: its words, its file, or both. */
function Words({ policy, version }: { policy: Policy; version: PolicyVersion }) {
  return (
    <div className="flex flex-col gap-3">
      {version.body !== '' && (
        <LongText lines={8} label={`version ${String(version.number)}`}>
          {version.body}
        </LongText>
      )}
      {version.file !== null && (
        <p className="text-body">
          <a
            href={versionFileHref(policy.id, version.id)}
            download
            className="font-medium text-ink underline underline-offset-4"
          >
            Download {version.file.name}
          </a>{' '}
          <span className="text-muted">({sizeText(version.file.bytes)})</span>
        </p>
      )}
      {version.body === '' && version.file === null && (
        <p className="text-body text-muted">Nothing written yet.</p>
      )}
    </div>
  );
}

const approvalItems = (version: PolicyVersion) => [
  {
    term: 'Approved',
    value: `${formatDay(version.approvedOn ?? '')}, recorded by ${personWords(version.approvedBy)}`,
  },
  { term: 'Takes effect', value: formatDay(version.effectiveOn ?? '') },
  ...(version.decision === null ? [] : [{ term: 'Decision', value: version.decision.name }]),
  ...(version.changeNote === ''
    ? []
    : [
        {
          term: 'What changed',
          value: <span className="whitespace-pre-line">{version.changeNote}</span>,
        },
      ]),
];

function History({ policyId }: { policyId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getPolicyHistory, { params: { policyId }, query }),
    [policyId],
  );
  return <RecordHistory load={load} what="this policy" />;
}

type Open =
  | 'retire'
  | 'discard'
  | { change: { choices: RegisterChoices; settings: RegisterSettings } }
  | { approve: readonly (Named & { decidedOn: string })[] };

function PolicyView({ initial }: { initial: Policy }) {
  const [policy, setPolicy] = useState(initial);
  const [open, setOpen] = useState<Open | null>(null);
  const [problem, setProblem] = useState('');
  const close = () => {
    setOpen(null);
  };
  const saved = (next: Policy) => {
    setProblem('');
    setPolicy(next);
    close();
  };
  const opening = (load: Promise<Open>) => {
    setProblem('');
    load.then(setOpen, () => {
      setProblem('The form did not open. Check your connection and try again.');
    });
  };
  const draft = policy.versions.find((version) => version.approvedOn === null);
  const inForce = policy.versions.find((version) => version.id === policy.inForce?.id);
  const coming = policy.versions.find((version) => version.id === policy.coming?.id);
  const earlier = policy.versions.filter(
    (version) => version !== draft && version !== inForce && version !== coming,
  );
  const unread = policy.readers.filter((reader) => reader.readAt === null).length;
  const retired = policy.retiredOn !== null;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance', to: GOVERNANCE_PATH },
          { label: 'Policies', to: POLICIES_PATH },
          { label: policy.title },
        ]}
        title={policy.title}
        eyebrow={<PolicyState row={policy} />}
        {...(policy.summary === '' ? {} : { description: policy.summary })}
        actions={
          !retired && (
            <>
              <LinkButton
                to={draftPath(policy.id)}
                variant={draft === undefined ? 'primary' : 'secondary'}
              >
                {draft === undefined ? 'Write a new version' : 'Change the draft'}
              </LinkButton>
              <Button
                onClick={() => {
                  opening(
                    Promise.all([loadPolicyChoices(), loadSettings()]).then(
                      ([choices, settings]) => ({ change: { choices, settings } }),
                    ),
                  );
                }}
              >
                Change details
              </Button>
              <Button
                onClick={() => {
                  setOpen('retire');
                }}
              >
                Retire
              </Button>
            </>
          )
        }
      />
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
      {retired && (
        <Notice tone="info" title={`Retired on ${formatDay(policy.retiredOn ?? '')}`}>
          Nobody is asked to read it any more. Its versions and who read them are kept.
        </Notice>
      )}
      {policy.reviewDue && (
        <Notice tone="warning" title="Its review is due">
          The date is {formatDay(policy.nextReviewOn ?? '')}.{' '}
          {draft === undefined
            ? 'If it still reads well, change the date under Change details. If not, write a new version.'
            : 'Recording the approval of the draft below sets the next one.'}
        </Notice>
      )}
      {draft !== undefined && !retired && (
        <Panel
          title={`Draft of version ${String(draft.number)}`}
          actions={
            <>
              <Button
                variant="dangerOutline"
                onClick={() => {
                  setOpen('discard');
                }}
              >
                Remove draft
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  opening(
                    loadPolicyDecisions(policy.id).then(({ decisions }) => ({
                      approve: decisions.map(({ id, title, decidedOn }) => ({
                        id,
                        name: title,
                        decidedOn,
                      })),
                    })),
                  );
                }}
              >
                Record its approval
              </Button>
            </>
          }
        >
          {draft.changeNote !== '' && (
            <SummaryList items={[{ term: 'What changed', value: draft.changeNote }]} />
          )}
          <Words policy={policy} version={draft} />
        </Panel>
      )}
      {coming !== undefined && (
        <Panel
          title={`Version ${String(coming.number)}, from ${formatDay(coming.effectiveOn ?? '')}`}
        >
          <SummaryList items={approvalItems(coming)} />
          <Words policy={policy} version={coming} />
        </Panel>
      )}
      <div className="grid gap-stack xl:grid-cols-[2fr_1fr]">
        <Panel
          title={
            inForce === undefined
              ? 'No version in force'
              : `Version ${String(inForce.number)}, in force`
          }
        >
          {inForce === undefined ? (
            <p className="text-body text-muted">
              Nobody can read this policy until a version is approved and its date has come.
            </p>
          ) : (
            <>
              <SummaryList items={approvalItems(inForce)} />
              <Words policy={policy} version={inForce} />
            </>
          )}
        </Panel>
        <Panel title="How it is kept">
          <SummaryList
            items={[
              { term: 'Category', value: policy.category },
              { term: 'Owner', value: policy.owner?.name ?? 'Nobody yet' },
              { term: 'Approved by', value: policy.board?.name ?? 'No group' },
              {
                term: 'Reviewed',
                value:
                  policy.reviewMonths === 1
                    ? 'Every month'
                    : `Every ${String(policy.reviewMonths)} months`,
              },
              {
                term: 'Next review',
                value: policy.nextReviewOn === null ? 'None set' : formatDay(policy.nextReviewOn),
              },
              {
                term: 'Asked to read it',
                value:
                  [
                    ...(policy.staffRead ? ['The team'] : []),
                    ...(policy.trusteesRead ? ['Trustees in the portal'] : []),
                  ].join(', ') || 'Nobody',
              },
            ]}
          />
        </Panel>
      </div>
      {policy.readers.length > 0 && (
        <Panel title="Who has read it">
          <p className="text-body text-muted">
            {unread === 0
              ? 'Everyone asked has said they have read the version in force.'
              : `${String(policy.read)} of ${String(policy.asked)} have said they have read the version in force. Those still to do so come first.`}
          </p>
          <DataTable
            caption="People asked to read the version in force"
            captionHidden
            columns={readerColumns}
            rows={policy.readers}
            rowKey={(row) => row.membershipId}
          />
        </Panel>
      )}
      {earlier.length > 0 && (
        <Panel title="Earlier versions">
          <ul className="flex flex-col divide-y divide-divider">
            {earlier.map((version) => (
              <li key={version.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
                <h3 className="text-body font-semibold text-ink">Version {version.number}</h3>
                <SummaryList items={approvalItems(version)} />
                <Words policy={policy} version={version} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <History
        key={policy.versions.map(({ id, approvedOn }) => `${id}${approvedOn ?? ''}`).join()}
        policyId={policy.id}
      />
      {open === 'retire' && (
        <RemoveDialog
          title="Retire this policy?"
          description="It leaves the library and nobody is asked to read it. Its versions and who read them are kept. A retired policy cannot be brought back, so add it again if you need it."
          submit="Retire policy"
          onClose={close}
          action={async () => {
            saved(await call(retirePolicy, { params: { policyId: policy.id } }));
          }}
        />
      )}
      {open === 'discard' && (
        <RemoveDialog
          title="Remove this draft?"
          description="What it says is lost. Approved versions are not touched."
          submit="Remove draft"
          onClose={close}
          action={async () => {
            saved(await call(discardPolicyDraft, { params: { policyId: policy.id } }));
          }}
        />
      )}
      {open !== null && typeof open === 'object' && 'change' in open && (
        <PolicyDialog policy={policy} {...open.change} onClose={close} onSaved={saved} />
      )}
      {open !== null && typeof open === 'object' && 'approve' in open && (
        <ApproveDialog
          policy={policy}
          decisions={open.approve}
          onClose={close}
          onSaved={saved}
          onChanged={async () => {
            saved(await loadPolicy(policy.id));
            setProblem(
              'This draft has changed since you opened it, so its approval is not recorded. Read what it says now, then record its approval.',
            );
          }}
        />
      )}
    </>
  );
}

function LoadedPolicy({ policyId }: { policyId: string }) {
  const { state, retry } = useLoad(loadPolicy, policyId);
  return (
    <WhenLoaded state={state} label="Loading the policy" retry={retry}>
      {(policy) => <PolicyView key={policy.id} initial={policy} />}
    </WhenLoaded>
  );
}

export default function PolicyPage() {
  return (
    <Gate permission="governance.policies.manage" title="Policy">
      <LoadedPolicy policyId={useParam('policyId')} />
    </Gate>
  );
}
