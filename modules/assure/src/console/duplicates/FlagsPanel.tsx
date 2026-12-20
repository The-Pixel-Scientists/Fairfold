// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  Dialog,
  ErrorSummary,
  Link,
  Notice,
  Panel,
  RadioGroup,
  Tag,
  WhenLoaded,
  useCan,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { flagDismissReasons } from '../../contracts/index.ts';
import type { DuplicateFlag } from '../../contracts/index.ts';
import { dismissFlag, loadFlags } from '../loaders.ts';
import { dismissReasonWords, formatMoment, signalWords } from '../words.ts';

const ADVISORY =
  'These are possible duplicates. Nothing has been blocked or held. Check each one in the records.';

const describe = (flag: DuplicateFlag) => `${signalWords[flag.signal]} another record`;

/**
 * The flags' columns. Only someone who can review duplicates in CRM gets a
 * link there; anyone else would land on a page they cannot open.
 */
const columnsFor = (
  reviewsInCrm: boolean,
  onDismiss: (flag: DuplicateFlag) => void,
): readonly Column<DuplicateFlag>[] => [
  {
    key: 'signal',
    header: 'Why it was flagged',
    rowHeader: true,
    cell: describe,
  },
  { key: 'raised', header: 'Raised', cell: (flag) => formatMoment(flag.raisedAt) },
  {
    key: 'status',
    header: 'Status',
    cell: (flag) =>
      flag.dismissal === null ? (
        <Tag tone="warning">Open</Tag>
      ) : (
        <span className="flex flex-col">
          <Tag tone="neutral">Dismissed</Tag>
          <span className="text-sm text-muted">
            {`${dismissReasonWords[flag.dismissal.reason]}, ${formatMoment(flag.dismissal.dismissedAt)}`}
          </span>
        </span>
      ),
  },
  {
    key: 'check',
    header: 'Check it',
    cell: (flag) => (
      <span className="flex flex-wrap items-center gap-2">
        {reviewsInCrm ? (
          <Link to="/crm/duplicates">Review in duplicates</Link>
        ) : (
          'Someone who reviews duplicates in CRM can check it'
        )}
        {flag.dismissal === null && (
          <Button
            variant="quiet"
            onClick={() => {
              onDismiss(flag);
            }}
          >
            Dismiss <span className="sr-only">{`flag: ${describe(flag)}`}</span>
          </Button>
        )}
      </span>
    ),
  },
];

const FIELDS = ['reason'] as const;

function DismissDialog({
  flag,
  onClose,
  onDismissed,
}: {
  flag: DuplicateFlag | null;
  onClose: () => void;
  onDismissed: (flag: DuplicateFlag) => void;
}) {
  const [reason, setReason] = useState('');
  const form = useSubmit(FIELDS, async () => {
    if (flag === null) return;
    onDismissed(await dismissFlag(flag.id, reason));
    setReason('');
    onClose();
  });
  return (
    <Dialog
      open={flag !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Dismiss flag"
      description="Say why this needs no action. The flag stays listed, marked as dismissed under your name, whenever these two records match in the same way. Dismissing changes neither record."
    >
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <RadioGroup
          legend="Why dismiss it?"
          name="reason"
          id="reason"
          value={reason}
          onValueChange={setReason}
          options={flagDismissReasons.map((value) => ({
            value,
            label: dismissReasonWords[value],
          }))}
          error={form.errorFor('reason')}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Dismiss flag
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** The advisory flags for one application. It shows only what the server returns. */
export function FlagsPanel({ applicationId }: { applicationId: string }) {
  const can = useCan('assure.duplicates.review');
  if (!can) return null;
  return <Flags applicationId={applicationId} />;
}

function Flags({ applicationId }: { applicationId: string }) {
  const { state, retry } = useLoad(loadFlags, applicationId);
  const reviewsInCrm = useCan('crm.duplicates.review');
  const [dismissing, setDismissing] = useState<DuplicateFlag | null>(null);
  const [changed, setChanged] = useState<ReadonlyMap<string, DuplicateFlag>>(new Map());
  const [said, setSaid] = useState('');
  return (
    <Panel title="Possible duplicates">
      <Notice tone="info" title="Flags are advisory">
        {ADVISORY}
      </Notice>
      <WhenLoaded state={state} label="Loading possible duplicates" retry={retry}>
        {({ flags }) => (
          <DataTable
            caption="Possible duplicates for this application"
            captionHidden
            columns={columnsFor(reviewsInCrm, (flag) => {
              setSaid('');
              setDismissing(flag);
            })}
            rows={flags.map((flag) => changed.get(flag.id) ?? flag)}
            rowKey={(flag) => flag.id}
            empty={<p className="text-muted">No possible duplicates found for this application.</p>}
          />
        )}
      </WhenLoaded>
      <p role="status" className="text-body text-success empty:hidden">
        {said}
      </p>
      <DismissDialog
        flag={dismissing}
        onClose={() => {
          setDismissing(null);
        }}
        onDismissed={(flag) => {
          setChanged(new Map([...changed, [flag.id, flag]]));
          setSaid('Flag dismissed.');
        }}
      />
    </Panel>
  );
}
