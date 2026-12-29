// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The awards the public page lists, read a page at a time from the server,
// and the ones staff keep off it with the reason.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber, formatMoney, isCurrency, messages } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  FormField,
  Input,
  Select,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useMemo, useState } from 'react';

import { engageMessages, holdBackAward, listAwardAgain } from '../../contracts/index.ts';
import type { PageAward, PageAwardQuery } from '../../contracts/index.ts';
import { loadPageAwards } from '../loaders.ts';
import { ConfirmDialog, FormDialog, None } from '../Page.tsx';
import { naming, topField } from '../problems.ts';
import { formatDay } from '../words.ts';

type View = PageAwardQuery['view'];

const nameOf = (award: PageAward): string => award.recipient ?? 'An individual';

const amountOf = ({ amountMinor, currency }: PageAward): string | null =>
  amountMinor === null || currency === null || !isCurrency(currency)
    ? null
    : formatMoney({ amountMinor, currency });

function HoldBack({
  award,
  onSaved,
  onClose,
}: {
  award: PageAward;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const form = useSubmit(
    ['reason'],
    naming(topField, async () => {
      if (reason.trim() === '') {
        throw new ProblemError(400, messages.fixFields, {
          errors: [{ field: 'reason', message: engageMessages.holdBack }],
        });
      }
      await call(holdBackAward, {
        params: { applicationId: award.applicationId },
        body: { reason },
      });
      onSaved();
    }),
  );
  return (
    <FormDialog
      title={`Keep the award to ${nameOf(award)} off the page?`}
      description="It comes off the page and out of its totals. The award itself does not change."
      submit="Keep it off"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="reason"
        label="Why"
        hint="Only your colleagues see this."
        error={form.errorFor('reason')}
      >
        <Input
          value={reason}
          autoComplete="off"
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

export function Awards({
  shown,
  onChanged,
}: {
  /** Whether the page lists awards at all. */
  shown: boolean;
  /** Called when an award has come off the page or gone back on it. */
  onChanged: () => void;
}) {
  const [view, setView] = useState<View>('shown');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  /** Where each page so far started, the first of them undefined. */
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([undefined]);
  const [attempt, setAttempt] = useState(0);
  const [asking, setAsking] = useState<{ award: PageAward; back: boolean } | null>(null);
  const cursor = cursors.at(-1);
  const asked = useMemo(
    () => ({
      query: {
        view,
        ...(search === '' ? {} : { search }),
        ...(cursor === undefined ? {} : { cursor }),
      },
      attempt,
    }),
    [view, search, cursor, attempt],
  );
  const { state, retry } = useLoad(loadAwards, asked);
  const start = () => {
    setCursors([undefined]);
  };
  const close = () => {
    setAsking(null);
  };
  const changed = () => {
    close();
    start();
    setAttempt((count) => count + 1);
    onChanged();
  };

  const columns: readonly Column<PageAward>[] = [
    { key: 'recipient', header: 'Awarded to', rowHeader: true, cell: nameOf },
    {
      key: 'programme',
      header: 'Programme',
      cell: (row) => (
        <span className="flex min-w-40 flex-col whitespace-normal">
          {row.programme}
          <span className="text-sm text-muted">{row.round}</span>
        </span>
      ),
    },
    { key: 'awardedOn', header: 'Released', cell: (row) => formatDay(row.awardedOn) },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (row) => amountOf(row) ?? <None words="Not recorded" />,
    },
    ...(view === 'held_back'
      ? [
          {
            key: 'reason',
            header: 'Why it is kept off',
            cell: (row: PageAward) => (
              <span className="flex min-w-48 max-w-96 wrap-anywhere whitespace-normal">
                {row.heldBack?.reason ?? ''}
              </span>
            ),
          },
        ]
      : []),
    {
      key: 'actions',
      header: 'Actions',
      cell: (row) => (
        <Button
          onClick={() => {
            setAsking({ award: row, back: view === 'held_back' });
          }}
        >
          {view === 'held_back' ? 'Put back' : 'Keep off the page'}{' '}
          <span className="sr-only">the award to {nameOf(row)}</span>
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {!shown && (
        <p className="text-body text-muted">
          The page does not list awards now. These are the ones it would.
        </p>
      )}
      <form
        role="search"
        aria-label="Awards"
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(typed.trim());
          start();
        }}
      >
        <FormField id="award-view" label="Show">
          <Select
            value={view}
            onChange={(event) => {
              setView(event.currentTarget.value === 'held_back' ? 'held_back' : 'shown');
              start();
            }}
          >
            <option value="shown">On the page</option>
            <option value="held_back">Kept off the page</option>
          </Select>
        </FormField>
        <FormField id="award-search" label="Organisation">
          <Input
            type="search"
            value={typed}
            maxLength={100}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
            }}
          />
        </FormField>
        <Button type="submit">Search</Button>
      </form>
      <WhenLoaded state={state} label="Loading awards" retry={retry}>
        {({ awards, total, nextCursor }) => (
          <>
            <p role="status" className="text-body text-muted">
              {formatNumber(total)} {total === 1 ? 'award' : 'awards'}
            </p>
            <DataTable
              caption={view === 'shown' ? 'Awards on the page' : 'Awards kept off the page'}
              captionHidden
              columns={columns}
              rows={awards}
              rowKey={(row) => row.applicationId}
              empty={
                <p className="text-body text-muted">
                  {search !== ''
                    ? 'No awards match.'
                    : view === 'shown'
                      ? 'No released awards to list yet.'
                      : 'No awards are kept off the page.'}
                </p>
              }
            />
            {(cursors.length > 1 || nextCursor !== null) && (
              <nav aria-label="Pages of awards" className="flex gap-2">
                {cursors.length > 1 && (
                  <Button
                    onClick={() => {
                      setCursors((so) => so.slice(0, -1));
                    }}
                  >
                    Newer awards
                  </Button>
                )}
                {nextCursor !== null && (
                  <Button
                    onClick={() => {
                      setCursors((so) => [...so, nextCursor]);
                    }}
                  >
                    Older awards
                  </Button>
                )}
              </nav>
            )}
          </>
        )}
      </WhenLoaded>
      {asking?.back === false && (
        <HoldBack award={asking.award} onSaved={changed} onClose={close} />
      )}
      {asking?.back === true && (
        <ConfirmDialog
          title={`Put the award to ${nameOf(asking.award)} back?`}
          description="It joins the page again, if the page lists awards like it, and the reason it was kept off is removed."
          submit="Put it back"
          onClose={close}
          action={async () => {
            await call(listAwardAgain, { params: { applicationId: asking.award.applicationId } });
            changed();
          }}
        />
      )}
    </div>
  );
}

/** The attempt is not sent: it only makes the list read again. */
const loadAwards = ({
  query,
}: {
  readonly query: Partial<PageAwardQuery>;
  readonly attempt: number;
}) => loadPageAwards(query);
