// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What goes with a bid: its files and notes, and the reports the funder
// wants once it is won.

import { call } from '@pixel-scientists/domain/api';
import type { FileView } from '@pixel-scientists/domain/files';
import {
  Button,
  DataTable,
  ErrorSummary,
  LongText,
  Panel,
  Tag,
  useCan,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { AddFile, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addBidFile,
  addBidNote,
  addBidReport,
  removeBidFile,
  removeBidReport,
  updateBidReport,
} from '../contracts/index.ts';
import type { Bid, BidFile, BidReport } from '../contracts/index.ts';
import { AreaField, DayField, TextField } from './Fields.tsx';
import { loadBid, sendBidFile } from './loaders.ts';
import { ConfirmDialog, FormDialog, RowButton } from './Page.tsx';
import { Due } from './parts.tsx';
import { bidFileHref } from './paths.ts';
import { naming, topField } from './problems.ts';
import { refuse } from './refuse.ts';
import { formatDay } from './words.ts';

type Changed = (bid: Bid, words: string) => void;

function FileDialog({
  bidId,
  onClose,
  onSaved,
}: {
  bidId: string;
  onClose: () => void;
  onSaved: (bid: Bid) => void;
}) {
  const [file, setFile] = useState<FileView | null>(null);
  const [what, setWhat] = useState('');
  const form = useSubmit(
    ['what', 'fileId'],
    naming(topField, async () => {
      if (file === null) {
        return refuse([{ field: 'body.fileId', message: 'Choose a file first.' }]);
      }
      onSaved(await call(addBidFile, { params: { bidId }, body: { fileId: file.id, what } }));
    }),
  );
  return (
    <FormDialog title="Add a file" submit="Add file" form={form} onClose={onClose}>
      {file === null ? (
        <AddFile
          label="File"
          hint="Such as the form as you sent it, or the offer letter. Up to 25 MB."
          send={sendBidFile}
          onAdded={(added) => {
            setFile(added);
            setWhat((before) => (before === '' ? added.name.replace(/\.[^.]+$/, '') : before));
          }}
        />
      ) : (
        <p role="status" className="text-body break-words text-ink">
          {file.name} is ready to add.
        </p>
      )}
      <TextField id="what" label="What it is" form={form} value={what} onChange={setWhat} />
    </FormDialog>
  );
}

export function BidFiles({ bid, onChanged }: { bid: Bid; onChanged: Changed }) {
  const manage = useCan('finder.bids.manage');
  const [open, setOpen] = useState<'add' | BidFile | null>(null);
  const close = () => {
    setOpen(null);
  };
  return (
    <Panel
      title="Files"
      actions={
        manage && (
          <Button
            onClick={() => {
              setOpen('add');
            }}
          >
            Add a file
          </Button>
        )
      }
    >
      {bid.files.length === 0 ? (
        <p className="text-body text-muted">No files yet.</p>
      ) : (
        <ul role="list" className="flex flex-col divide-y divide-divider">
          {bid.files.map((each) => (
            <li
              key={each.id}
              className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3 first:pt-0"
            >
              <div className="min-w-0">
                <p className="text-body font-medium break-words text-ink">
                  <a
                    className="underline underline-offset-4"
                    href={bidFileHref(bid.id, each.id)}
                    download
                  >
                    {each.what}
                  </a>
                </p>
                <p className="text-sm break-words text-muted">
                  {each.file.name}, {each.by ?? 'a former member'}
                </p>
              </div>
              {manage && (
                <RowButton
                  variant="dangerOutline"
                  about={each.what}
                  onClick={() => {
                    setOpen(each);
                  }}
                >
                  Remove
                </RowButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {open === 'add' && (
        <FileDialog
          bidId={bid.id}
          onClose={close}
          onSaved={(after) => {
            close();
            onChanged(after, 'File added.');
          }}
        />
      )}
      {open !== null && open !== 'add' && (
        <ConfirmDialog
          title={`Remove ${open.what}?`}
          description="Nobody can open it from this bid afterwards."
          submit="Remove file"
          tone="danger"
          action={async () => {
            await call(removeBidFile, { params: { bidId: bid.id, fileId: open.id } });
            close();
            onChanged(await loadBid(bid.id), 'File removed.');
          }}
          onClose={close}
        />
      )}
    </Panel>
  );
}

export function BidNotes({ bid, onChanged }: { bid: Bid; onChanged: Changed }) {
  const manage = useCan('finder.bids.manage');
  const [body, setBody] = useState('');
  const form = useSubmit(
    ['body'],
    naming(topField, async () => {
      const after = await call(addBidNote, { params: { bidId: bid.id }, body: { body } });
      setBody('');
      onChanged(after, 'Note added.');
    }),
  );
  return (
    <Panel title="Notes">
      {bid.notes.length === 0 ? (
        <p className="text-body text-muted">No notes yet.</p>
      ) : (
        <ul role="list" className="flex flex-col divide-y divide-divider">
          {bid.notes.map((note) => (
            <li key={note.id} className="flex flex-col gap-1 py-3 first:pt-0">
              <LongText label="the note">{note.body}</LongText>
              <p className="text-sm text-muted">
                {note.by ?? 'A former member'}, {formatDay(note.at)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {manage && (
        <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-3">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <AreaField
            id="body"
            label="Add a note"
            hint="Such as what the funder said on the phone. Leave out anything that says who a person you help is."
            rows={3}
            form={form}
            value={body}
            onChange={setBody}
          />
          <div>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              Add note
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}

function ReportDialog({
  bidId,
  report,
  onClose,
  onSaved,
}: {
  bidId: string;
  report: BidReport | null;
  onClose: () => void;
  onSaved: (bid: Bid) => void;
}) {
  const opened = useOpened(report);
  const [name, setName] = useState(report?.name ?? '');
  const [dueOn, setDueOn] = useState<string | null>(report?.dueOn ?? null);
  const [sentOn, setSentOn] = useState<string | null>(report?.sentOn ?? null);
  const form = useSubmit(
    ['name', 'dueOn', 'sentOn'],
    naming(topField, async () => {
      if (dueOn === null) {
        return refuse([{ field: 'body.dueOn', message: 'Enter the day it is due.' }]);
      }
      const body = { name, dueOn, sentOn };
      onSaved(
        await (report === null
          ? call(addBidReport, { params: { bidId }, body })
          : opened((options) =>
              call(updateBidReport, { params: { bidId, reportId: report.id }, body }, options),
            )),
      );
    }),
  );
  return (
    <FormDialog
      title={report === null ? 'Add a report' : `Change ${report.name}`}
      submit="Save report"
      form={form}
      onClose={onClose}
    >
      <TextField
        id="name"
        label="Name"
        hint="Such as First year report."
        form={form}
        value={name}
        onChange={setName}
      />
      <DayField
        id="dueOn"
        label="When the funder must have it"
        form={form}
        value={dueOn}
        onChange={setDueOn}
      />
      <DayField
        id="sentOn"
        label="The day you sent it"
        optional
        form={form}
        value={sentOn}
        onChange={setSentOn}
      />
    </FormDialog>
  );
}

export function BidReports({ bid, onChanged }: { bid: Bid; onChanged: Changed }) {
  const manage = useCan('finder.bids.manage');
  const [open, setOpen] = useState<{ kind: 'edit' | 'remove'; report: BidReport | null } | null>(
    null,
  );
  const close = () => {
    setOpen(null);
  };
  const columns: readonly Column<BidReport>[] = [
    { key: 'name', header: 'Report', rowHeader: true, cell: (row) => row.name },
    { key: 'due', header: 'Due', cell: (row) => <Due on={row.dueOn} daysLeft={row.daysLeft} /> },
    {
      key: 'sent',
      header: 'Sent',
      cell: (row) =>
        row.sentOn !== null ? (
          formatDay(row.sentOn)
        ) : (
          <Tag tone={(row.daysLeft ?? 0) < 0 ? 'danger' : 'neutral'}>
            {(row.daysLeft ?? 0) < 0 ? 'Late' : 'Not yet'}
          </Tag>
        ),
    },
    ...(manage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: BidReport) => (
              <span className="flex gap-3">
                <RowButton
                  about={row.name}
                  onClick={() => {
                    setOpen({ kind: 'edit', report: row });
                  }}
                >
                  Edit
                </RowButton>
                <RowButton
                  variant="dangerOutline"
                  about={row.name}
                  onClick={() => {
                    setOpen({ kind: 'remove', report: row });
                  }}
                >
                  Remove
                </RowButton>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Reports to the funder"
      actions={
        manage && (
          <Button
            onClick={() => {
              setOpen({ kind: 'edit', report: null });
            }}
          >
            Add a report
          </Button>
        )
      }
    >
      <DataTable
        caption="Reports due and sent"
        captionHidden
        columns={columns}
        rows={bid.reports}
        rowKey={(row) => row.id}
        empty="None yet. Add each report the funder has asked for, with the day it is due."
      />
      {open?.kind === 'edit' && (
        <ReportDialog
          bidId={bid.id}
          report={open.report}
          onClose={close}
          onSaved={(after) => {
            close();
            onChanged(after, 'Report saved.');
          }}
        />
      )}
      {open?.kind === 'remove' && open.report !== null && (
        <ConfirmDialog
          title={`Remove ${open.report.name}?`}
          description="Nobody is reminded of it afterwards."
          submit="Remove report"
          tone="danger"
          action={async () => {
            if (open.report === null) return;
            await call(removeBidReport, {
              params: { bidId: bid.id, reportId: open.report.id },
            });
            close();
            onChanged(await loadBid(bid.id), 'Report removed.');
          }}
          onClose={close}
        />
      )}
    </Panel>
  );
}
