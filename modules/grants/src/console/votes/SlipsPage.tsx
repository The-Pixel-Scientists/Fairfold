// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Printed voting codes, the one time they show (ADR 0068): a slip for each,
// to cut out and hand over, with a QR code that opens the voting page with
// the code filled in.

import { csvText } from '@pixel-scientists/domain/platform';
import { Button, PageHeader, QrCode, saveText, useLeaveGuard } from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import type { VoteDetail } from '../../contracts/index.ts';
import { countOf } from '../assessment/words.ts';
import { formatLocal } from '../programme/format.ts';
import { AskFirst } from './parts.tsx';
import type { Slips } from './parts.tsx';

export function SlipsPage({
  vote,
  slips,
  onDone,
}: {
  vote: VoteDetail;
  slips: Slips;
  onDone: () => void;
}) {
  const [kept, setKept] = useState(false);
  useLeaveGuard(!kept);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current?.focus();
  }, []);
  const address = vote.publicUrl.replace(/^https?:\/\//, '');
  return (
    <>
      <div
        ref={top}
        tabIndex={-1}
        role="group"
        aria-label="Printed voting codes"
        className="print:hidden"
      >
        <PageHeader
          title="Printed voting codes"
          description={`${countOf(slips.codes.length, 'code')} for ${vote.title}. Print or download them now: once you leave this page nobody can see them again.`}
          actions={
            <>
              <Button
                variant="primary"
                onClick={() => {
                  setKept(true);
                  window.print();
                }}
              >
                Print the slips
              </Button>
              <Button
                onClick={() => {
                  setKept(true);
                  saveText(
                    `voting-codes-${vote.id.slice(0, 8)}.csv`,
                    csvText(
                      ['Code', 'Link', 'Where they are going'],
                      slips.codes.map((code) => [code, `${vote.publicUrl}#${code}`, slips.batch]),
                    ),
                    'text/csv;charset=utf-8',
                  );
                }}
              >
                Download CSV
              </Button>
              {kept ? (
                <Button onClick={onDone}>Back to the vote</Button>
              ) : (
                <AskFirst
                  button="Back to the vote"
                  title="Leave without printing?"
                  confirm="Leave them"
                  onConfirm={() => {
                    onDone();
                    return Promise.resolve();
                  }}
                >
                  You have not printed or downloaded these codes, and nobody can see them again.
                </AskFirst>
              )}
            </>
          }
        />
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 print:grid-cols-2 print:gap-0">
        {slips.codes.map((code) => (
          <li
            key={code}
            className="flex break-inside-avoid items-center gap-4 rounded-lg border border-divider p-4 print:rounded-none print:border-dashed"
          >
            <QrCode
              value={`${vote.publicUrl}#${code}`}
              label={`QR code that opens the voting page with the code ${code}`}
              className="size-24 shrink-0"
            />
            <div className="flex min-w-0 flex-col gap-1">
              <strong className="font-medium text-ink">{vote.title}</strong>
              <span className="font-mono text-body text-ink">{code}</span>
              <span className="text-xs break-all text-muted">Scan, or go to {address}</span>
              <span className="text-xs text-muted">
                One vote. Closes {formatLocal(vote.closesAt)}.
              </span>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
