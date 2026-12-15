// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Exporting the audit log to a CSV file. The API does the work as a job
// (ADR 0009): asking takes step-up and answers with a request id, and this
// panel reads the request until its file is ready. The filters sent are the
// ones the address holds, so the file holds what the table shows, in full.
// Only the member who asked can read the request or download the file.

import { exportAuditEvents, readAuditExport } from '@pixel-scientists/domain/platform/audit-log';
import type { JobRequest } from '@pixel-scientists/domain/platform/subject-access';
import {
  Button,
  Notice,
  asProblem,
  buttonClassName,
  useTenantTimeZone,
  zoneWords,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../../api.ts';
import { usePolled } from '../subject-access/common.tsx';
import { downloadPath } from '../subject-access/paths.ts';
import { useStepUp } from '../team/useStepUp.tsx';
import type { AuditFilters } from './query.ts';
import { formatWhen } from './words.ts';

const finished = ({ status }: JobRequest) => status !== 'queued' && status !== 'running';

const finalWords: Partial<Record<JobRequest['status'], string>> = {
  ready: 'Your audit log export is ready to download.',
  failed: 'The audit log export could not be made.',
  expired: 'This audit log export has been deleted.',
};

function Status({ request }: { request: JobRequest }) {
  const timeZone = useTenantTimeZone();
  switch (request.status) {
    case 'queued':
    case 'running':
      return (
        <Notice tone="info" title="Your export is being made">
          <p>A large log can take a few minutes. This updates by itself.</p>
        </Notice>
      );
    case 'ready':
      return (
        <Notice
          tone="success"
          title="Your export is ready"
          action={
            <a href={downloadPath(request.fileId)} className={buttonClassName('primary')}>
              Download audit log (CSV)
            </a>
          }
        >
          <p>
            You can download it until {formatWhen(request.expiresAt, timeZone)}{' '}
            {zoneWords(timeZone)}, then it is deleted. Only you can download it.
          </p>
        </Notice>
      );
    case 'failed':
      return (
        <Notice tone="danger" title="The export could not be made">
          <p>No file was made. Export the log again, or ask an administrator to check your role.</p>
        </Notice>
      );
    case 'expired':
      return (
        <Notice tone="warning" title="This export has been deleted">
          <p>Exports are deleted after a few days. Export the log again for a new file.</p>
        </Notice>
      );
  }
}

function Progress({ requestId }: { requestId: string }) {
  const read = useCallback(() => callApi(readAuditExport, { params: { requestId } }), [requestId]);
  const { state, retry } = usePolled(read, finished);
  return (
    <>
      <p role="status" className="sr-only">
        {state.status === 'ready' && state.changed ? finalWords[state.value.status] : ''}
      </p>
      {state.status === 'ready' && <Status request={state.value} />}
      {(state.status === 'failed' || state.status === 'notFound') && (
        <Notice
          tone="danger"
          title="We could not check your export"
          action={<Button onClick={retry}>Try again</Button>}
        >
          <p>{state.status === 'failed' ? state.message : 'The export was not found.'}</p>
        </Notice>
      )}
    </>
  );
}

/** The button that asks for the export, for the page header. */
export function ExportButton({
  filters,
  onStarted,
  onProblem,
}: {
  filters: AuditFilters;
  onStarted: (requestId: string) => void;
  onProblem: (problem: string | null) => void;
}) {
  const stepUp = useStepUp();
  const [pending, setPending] = useState(false);

  async function start() {
    if (pending) return;
    setPending(true);
    onProblem(null);
    try {
      const accepted = await stepUp.run(() => callApi(exportAuditEvents, { body: filters }));
      if (accepted !== null) onStarted(accepted.requestId);
    } catch (error) {
      onProblem(asProblem(error)?.detail ?? 'The export could not be asked for. Try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button aria-disabled={pending || undefined} onClick={() => void start()}>
        Export to CSV
      </Button>
      {stepUp.dialog}
    </>
  );
}

/** What became of the export asked for on this visit, and any problem asking. */
export function ExportProgress({
  requestId,
  problem,
}: {
  requestId: string | null;
  problem: string | null;
}) {
  return (
    <>
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {requestId !== null && <Progress key={requestId} requestId={requestId} />}
    </>
  );
}
