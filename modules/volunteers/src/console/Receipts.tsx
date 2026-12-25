// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The receipts with one claim. The volunteer adds them on the portal; a
// member adds one for somebody who handed over paper. Opening one is
// recorded, and they are fixed once approval is asked for.

import { call } from '@pixel-scientists/domain/api';
import { fileTypeExtensions } from '@pixel-scientists/domain/files';
import {
  Button,
  DataTable,
  FormDialog,
  FormField,
  Panel,
  refuse,
  useCan,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { ConfirmDialog } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  formatInstantDay,
  MAX_RECEIPTS,
  receiptTypes,
  removeClaimReceipt,
} from '../contracts/index.ts';
import type { Claim } from '../contracts/index.ts';
import { receiptHref, uploadReceipt } from './loaders.ts';

type Receipt = Claim['receipts'][number];

/** The picker offers the types the server keeps; it checks each file again by its bytes. */
const accept = receiptTypes.flatMap((type) => fileTypeExtensions[type]).join(',');

const size = (bytes: number): string =>
  bytes < 1_000_000
    ? `${String(Math.max(1, Math.round(bytes / 1000)))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;

export function ReceiptLink({ claimId, receipt }: { claimId: string; receipt: Receipt }) {
  return (
    <a
      className="text-accent underline underline-offset-2 [overflow-wrap:anywhere] hover:no-underline"
      href={receiptHref(claimId, receipt.id)}
    >
      {receipt.name}
    </a>
  );
}

function AddDialog({
  claimId,
  onAdded,
  onClose,
}: {
  claimId: string;
  onAdded: (receipt: Receipt) => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const form = useSubmit(['file'], async () => {
    if (file === null) refuse('file', 'Choose a photo or a PDF of the receipt.');
    onAdded(await uploadReceipt(claimId, file));
  });
  return (
    <FormDialog
      title="Add a receipt"
      description="A photo or a PDF, up to 10 MB. It is checked for viruses before it is kept, and the volunteer sees it on their claim."
      submit={form.pending ? 'Adding…' : 'Add receipt'}
      form={form}
      onClose={onClose}
    >
      <FormField id="file" label="File" error={form.errorFor('file') ?? form.errorFor('body')}>
        <input
          id="file"
          type="file"
          accept={accept}
          className="text-body text-ink"
          onChange={(event) => {
            setFile(event.currentTarget.files?.[0] ?? null);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

export function Receipts({
  claim,
  onChange,
}: {
  claim: Claim;
  /** The claim's receipts as they are now, and what was done. */
  onChange: (receipts: Receipt[], said: string) => void;
}) {
  const timeZone = useTenantTimeZone();
  const early = claim.status === 'claimed' || claim.status === 'returned';
  const change = useCan('volunteers.expenses.check') && early;
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Receipt | null>(null);
  const { receipts } = claim;
  const columns: readonly Column<Receipt>[] = [
    {
      key: 'name',
      header: 'Receipt',
      rowHeader: true,
      cell: (receipt) => (
        <span className="block min-w-40 whitespace-normal">
          <ReceiptLink claimId={claim.id} receipt={receipt} />
          <span className="block text-sm font-normal text-muted">{size(receipt.bytes)}</span>
        </span>
      ),
    },
    {
      key: 'added',
      header: 'Added',
      cell: ({ uploadedAt }) => formatInstantDay(uploadedAt, timeZone),
    },
    ...(change
      ? [
          {
            key: 'remove',
            header: 'Change',
            cell: (receipt: Receipt) => (
              <Button
                variant="dangerOutline"
                onClick={() => {
                  setRemoving(receipt);
                }}
              >
                Remove <span className="sr-only">{receipt.name}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Receipts"
      actions={
        change && receipts.length < MAX_RECEIPTS ? (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Add a receipt
          </Button>
        ) : undefined
      }
    >
      {receipts.length === 0 ? (
        <p className="text-body text-muted">
          {early
            ? 'None yet. The volunteer can add photos or PDFs of them on the portal.'
            : 'None were added here.'}
        </p>
      ) : (
        <DataTable
          caption="Receipts with this claim"
          captionHidden
          columns={columns}
          rows={receipts}
          rowKey={({ id }) => id}
        />
      )}
      {adding && (
        <AddDialog
          claimId={claim.id}
          onClose={() => {
            setAdding(false);
          }}
          onAdded={(receipt) => {
            setAdding(false);
            onChange([...receipts, receipt], `${receipt.name} is added.`);
          }}
        />
      )}
      {removing !== null && (
        <ConfirmDialog
          title="Remove this receipt?"
          description={`${removing.name} is deleted, and the volunteer no longer sees it on their claim.`}
          submit="Remove receipt"
          tone="danger"
          onClose={() => {
            setRemoving(null);
          }}
          action={async () => {
            await call(removeClaimReceipt, {
              params: { claimId: claim.id, fileId: removing.id },
            });
            setRemoving(null);
            onChange(
              receipts.filter(({ id }) => id !== removing.id),
              `${removing.name} is removed.`,
            );
          }}
        />
      )}
    </Panel>
  );
}
