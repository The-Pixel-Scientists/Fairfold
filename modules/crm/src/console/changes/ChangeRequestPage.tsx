// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One organisation change request (#197): each field asked for beside what
// the record holds now, then approve, or decline with a reason the
// applicant sees.

import { changeRequestStates, organisationChangeFields } from '@pixel-scientists/party/contracts';
import type { ChangeRequest, OrganisationChangeField } from '@pixel-scientists/party/contracts';
import {
  asProblem,
  Button,
  DataTable,
  FormField,
  Link,
  LongText,
  PageHeader,
  Panel,
  Tag,
  Textarea,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { useParam } from '../Gate.tsx';
import { Needs } from '../Needs.tsx';
import { organisationPath } from '../paths.ts';
import { approve, CHANGES_PATH, decline, fieldValues, loadChange, stateTones } from './api.ts';

interface FieldRow {
  field: OrganisationChangeField;
  now: string;
  asked: string;
}

const columns: readonly Column<FieldRow>[] = [
  {
    key: 'field',
    header: 'Detail',
    rowHeader: true,
    cell: (row) => organisationChangeFields[row.field],
  },
  {
    key: 'now',
    header: 'On the record now',
    cell: (row) => (
      <span className="block max-w-72 wrap-anywhere whitespace-normal">{row.now || 'Blank'}</span>
    ),
  },
  {
    key: 'asked',
    header: 'Asked for',
    cell: (row) => (
      <span className="block max-w-72 font-medium wrap-anywhere whitespace-normal">
        {row.asked || 'Blank'}
      </span>
    ),
  },
];

function Decide({
  request,
  onDone,
}: {
  request: ChangeRequest;
  onDone: (next: ChangeRequest) => void;
}) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const run = (work: Promise<ChangeRequest>) => {
    setBusy(true);
    setProblem('');
    work.then(onDone).catch((error: unknown) => {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      setBusy(false);
    });
  };
  return (
    <Panel title="Decide">
      <div className="flex flex-col gap-4">
        {problem !== '' && (
          <p role="alert" className="text-body text-danger">
            {problem}
          </p>
        )}
        {declining ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim() === '') {
                setProblem('Say why, so the applicant knows what to do next.');
                return;
              }
              run(decline(request.id, reason));
            }}
          >
            <FormField
              id="decline-reason"
              label="Why you are declining it"
              hint="The applicant sees this on their organisation page."
            >
              <Textarea
                rows={3}
                maxLength={1000}
                value={reason}
                onChange={(event) => {
                  setReason(event.currentTarget.value);
                }}
              />
            </FormField>
            <div className="flex flex-wrap gap-3">
              <Button type="submit" variant="danger" disabled={busy}>
                Decline the change
              </Button>
              <Button
                variant="quiet"
                onClick={() => {
                  setDeclining(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-3">
            <Button
              variant="primary"
              disabled={busy || request.proposed === null || !request.organisation.current}
              onClick={() => {
                run(approve(request.id));
              }}
            >
              Approve and update the record
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setDeclining(true);
              }}
            >
              Decline
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

function RequestView({ initial }: { initial: ChangeRequest }) {
  const may = useCan('party.records.manage');
  // Whoever decides changes does not always read CRM records, and the record's page is not there for them.
  const canOpenRecord = useCan('crm.records.read');
  const [request, setRequest] = useState(initial);
  const now = fieldValues(request.current);
  const asked = request.proposed === null ? null : fieldValues(request.proposed);
  const rows: FieldRow[] = request.changedFields.map((field) => ({
    field,
    now: now[field] ?? '',
    asked: asked?.[field] ?? 'Erased',
  }));
  const name = request.organisation.name || 'Unnamed organisation';
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Organisation changes', to: CHANGES_PATH }, { label: name }]}
        title={`Change to ${name}`}
        eyebrow={<Tag tone={stateTones[request.state]}>{changeRequestStates[request.state]}</Tag>}
        description={`Asked by ${request.requestedBy.name ?? 'a former contact'}.`}
      />
      {canOpenRecord ? (
        <p className="text-body">
          <Link to={organisationPath(request.organisation.id)}>Open the organisation record</Link>
          {!request.organisation.current &&
            '. This record was merged into another or erased, so the change cannot be made.'}
        </p>
      ) : (
        !request.organisation.current && (
          <p className="text-body">
            This record was merged into another or erased, so the change cannot be made.
          </p>
        )
      )}
      <DataTable
        caption="What was asked for"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.field}
      />
      {request.state === 'declined' && request.reason !== '' && (
        <Panel title="Why it was declined">
          <LongText lines={8} className="text-body">
            {request.reason}
          </LongText>
        </Panel>
      )}
      {request.state !== 'pending' && request.decidedBy !== null && (
        <p className="text-body text-muted">
          {changeRequestStates[request.state]} by {request.decidedBy.name ?? 'a former member'}.
        </p>
      )}
      {may && request.state === 'pending' && <Decide request={request} onDone={setRequest} />}
    </>
  );
}

function Request({ requestId }: { requestId: string }) {
  const { state, retry } = useLoad(loadChange, requestId);
  return (
    <WhenLoaded state={state} label="Loading the change" retry={retry}>
      {(request) => <RequestView initial={request} />}
    </WhenLoaded>
  );
}

/** One change asked for, to approve or decline. */
export default function ChangeRequestPage() {
  const requestId = useParam('requestId');
  return (
    <Needs permission="party.records.read">
      <Request requestId={requestId} />
    </Needs>
  );
}
