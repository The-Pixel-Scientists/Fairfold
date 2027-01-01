// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A record's merges and undone merges, newest first (ADR 0025). Members who
// may merge can undo any merge not undone yet, after a question in a dialog
// and a recent sign-in: the other record comes back with exactly the rows the
// merge moved. The refusal the API gives is shown as it says it. The section
// is history beside the record, so it appears only once its records have
// loaded: a record with no merges, or whose merges could not be read, shows
// none.

import { call } from '@pixel-scientists/domain/api';
import type { PartyKind } from '@pixel-scientists/party/contracts';
import { Button, DataTable, Dialog, Panel, asProblem, useCan, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useCallback, useRef, useState } from 'react';

import { listPartyMerges, reverseMerge } from '../contracts/index.ts';
import type { MergeRecord } from '../contracts/index.ts';
import { PartyLink } from './labels.tsx';
import { useStepUp } from './useStepUp.tsx';
import { formatMoment } from './words.ts';

const UNEXPECTED = 'Something went wrong. Try again.';

function what(row: MergeRecord, id: string): string {
  if (row.kind === 'unmerge') return 'Merge undone';
  return row.survivorId === id ? 'Merged into this record' : 'Merged into another record';
}

function Undo({
  record,
  person,
  onDone,
}: {
  record: MergeRecord;
  person: boolean;
  onDone: () => void;
}) {
  const step = useStepUp();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const key = useRef(crypto.randomUUID());

  async function undo() {
    if (pending) return;
    setPending(true);
    try {
      const done = await step.run(() =>
        call(
          reverseMerge,
          { params: { mergeRecordId: record.id } },
          { idempotencyKey: key.current },
        ),
      );
      if (done === null) return;
      setOpen(false);
      onDone();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? UNEXPECTED);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        Undo merge
        <span className="sr-only"> made {formatMoment(record.decidedAt)}</span>
      </Button>
      <Dialog
        open={open && !step.asking}
        onOpenChange={(next) => {
          if (!next) setOpen(false);
        }}
        title="Undo this merge"
        description={`The other record comes back as it was, with what the merge moved to this record. Anything added to this record since stays here.${
          person ? ' If they asked you to stop marketing since, both records keep that.' : ''
        }`}
        actions={
          <>
            <Button
              variant="danger"
              aria-disabled={pending || undefined}
              onClick={() => void undo()}
            >
              {pending ? 'Undoing…' : 'Undo the merge'}
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setOpen(false);
              }}
            >
              Cancel
            </Button>
          </>
        }
      >
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
      </Dialog>
      {step.dialog}
    </>
  );
}

const load = (partyId: string) =>
  call(listPartyMerges, { params: { partyId } }).then(({ records }) => records);

/** The merges section of an organisation's or person's page. */
export function Merges({
  kind,
  id,
  onUndone,
}: {
  kind: PartyKind;
  id: string;
  onUndone: (words: string) => void;
}) {
  const { state, retry } = useLoad(load, id);
  const may = useCan('crm.parties.merge');
  const undone = useCallback(() => {
    retry();
    onUndone('Merge undone. The other record is back.');
  }, [retry, onUndone]);
  if (state.status !== 'ready' || state.value.length === 0) return null;
  const records = state.value;
  // Any merge not undone yet; later merges stay as they are.
  const reversed = new Set(records.map(({ reverses }) => reverses));
  const undoable = (row: MergeRecord) => row.kind === 'merge' && !reversed.has(row.id);
  const columns: Column<MergeRecord>[] = [
    { key: 'when', header: 'When', rowHeader: true, cell: (row) => formatMoment(row.decidedAt) },
    { key: 'what', header: 'What happened', cell: (row) => what(row, id) },
    {
      key: 'other',
      header: 'Other record',
      cell: (row) => (
        <PartyLink kind={kind} id={row.survivorId === id ? row.loserId : row.survivorId} />
      ),
    },
  ];
  if (may && records.some(undoable)) {
    columns.push({
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      cell: (row) =>
        undoable(row) ? <Undo record={row} person={kind === 'person'} onDone={undone} /> : null,
    });
  }
  return (
    <Panel title="Merges">
      <DataTable
        caption="Merges of this record"
        captionHidden
        columns={columns}
        rows={records}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}
