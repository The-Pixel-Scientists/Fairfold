// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What volunteering cost someone: a claim made of lines, and every claim
// with where it stands. A claim can be changed or withdrawn until a member
// of staff has checked it.

import { apiBasePath, upload } from '@pixel-scientists/domain/api';
import { currencySchema, formatMoney, todayIn } from '@pixel-scientists/domain/platform';
import {
  MAX_CLAIM_ITEMS,
  MAX_RECEIPTS,
  addMyReceipt,
  changeMyClaim,
  formatDay,
  formatInstantDay,
  getMyReceipt,
  listMyClaims,
  makeMyClaim,
  receiptTypes,
  removeMyReceipt,
  withdrawMyClaim,
} from '@pixel-scientists/volunteers/contracts';
import type { MyClaim, MyClaims } from '@pixel-scientists/volunteers/contracts';
import {
  Button,
  ErrorSummary,
  ExpenseLines,
  FormField,
  Tag,
  Textarea,
  expenseField,
  expenseFields,
  expenseItems,
  expenseLineOf,
  expenseLineProblems,
  newExpenseLine,
  useLeaveGuard,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { ExpenseLine, TagTone } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { useOwnFiles } from '../own/files.ts';
import { OwnFiles } from '../own/OwnFiles.tsx';
import { useRead } from '../party/useRead.ts';
import { AskFirst, Card, Said, OwnScreen, naming, refuseFields, useChange } from '../own/parts.tsx';
import { VolunteerPage } from './parts.tsx';
import type { Change } from '../own/parts.tsx';

const readClaims = () => callApi(listMyClaims, {});

/** How many claims show at a time. */
const STEP = 20;

const standing: Record<MyClaim['status'], { tone: TagTone; words: string }> = {
  claimed: { tone: 'info', words: 'Waiting to be checked' },
  returned: { tone: 'warning', words: 'Sent back to you' },
  asked: { tone: 'info', words: 'Waiting for approval' },
  approved: { tone: 'success', words: 'Approved, waiting to be paid' },
  refused: { tone: 'neutral', words: 'Not approved' },
  paid: { tone: 'success', words: 'Paid' },
  withdrawn: { tone: 'neutral', words: 'Withdrawn' },
};

function money(amountMinor: number, currency: string): string {
  const known = currencySchema.safeParse(currency);
  return formatMoney({ amountMinor, currency: known.success ? known.data : 'GBP' });
}

function ClaimForm({
  claims,
  claim,
  onSave,
  onCancel,
}: {
  claims: MyClaims;
  /** The claim being changed; none to make a new one. */
  claim: MyClaim | null;
  onSave: (claims: MyClaims) => void;
  onCancel: () => void;
}) {
  const today = todayIn(useTenantTimeZone());
  const currency = claim?.currency ?? claims.currency;
  const [lines, setLines] = useState<readonly ExpenseLine[]>(() =>
    claim === null
      ? [newExpenseLine(today)]
      : claim.lines.map((line) => expenseLineOf(line, currency)),
  );
  const [note, setNote] = useState(claim?.note ?? '');
  const opened = useOpened(claim);
  const form = useSubmit(
    [...expenseFields(lines), 'note'],
    naming(expenseField, async () => {
      refuseFields(expenseLineProblems(lines, claims.kinds));
      const body = { note, items: expenseItems(lines, claims.kinds) };
      onSave(
        claim === null
          ? await callApi(makeMyClaim, { body })
          : await opened((options) =>
              callApi(changeMyClaim, { params: { claimId: claim.id }, body }, options),
            ),
      );
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <ExpenseLines
        lines={lines}
        onChange={setLines}
        kinds={claims.kinds}
        currency={currency}
        today={today}
        errorFor={form.errorFor}
        max={MAX_CLAIM_ITEMS}
      />
      <FormField
        id="note"
        label="Note (optional)"
        hint="Anything that helps us check the claim. You can add photos of your receipts once the claim is sent."
        error={form.errorFor('note')}
      >
        <Textarea
          rows={3}
          maxLength={1000}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button
          type="submit"
          variant="primary"
          className="w-full sm:w-auto"
          aria-disabled={form.pending || undefined}
        >
          {claim === null ? 'Send claim' : 'Save and send again'}
        </Button>
        <Button className="w-full sm:w-auto" onClick={onCancel}>
          {claim === null ? 'Cancel' : 'Leave it as it is'}
        </Button>
      </div>
    </form>
  );
}

/** The receipts with one claim, sent and taken out one at a time. */
function useReceipts({ id, receipts }: MyClaim) {
  const attached = useOwnFiles(
    {
      send: async (fieldId, file, options) => ({
        fieldId,
        ...(await upload(addMyReceipt, { params: { claimId: id } }, file, options)),
      }),
      remove: (fileId) => callApi(removeMyReceipt, { params: { claimId: id, fileId } }),
      hrefFor: (fileId) =>
        `${apiBasePath}${getMyReceipt.path
          .replace(':claimId', encodeURIComponent(id))
          .replace(':fileId', encodeURIComponent(fileId))}`,
    },
    receipts.map((file) => ({ ...file, fieldId: id })),
  );
  useLeaveGuard(
    attached.uploading,
    'A receipt is still being added. If you leave this page, it will not be.',
  );
  return attached;
}

function Claim({
  claim,
  timeZone,
  change,
  onChange,
}: {
  claim: MyClaim;
  timeZone: string;
  change: Change<MyClaims>;
  onChange: () => void;
}) {
  const { tone, words } = standing[claim.status];
  const total = money(claim.totalMinor, claim.currency);
  const what = `claim for ${total}`;
  const open = claim.status === 'claimed' || claim.status === 'returned';
  const attached = useReceipts(claim);
  return (
    <Card>
      <div className="flex flex-col items-start gap-1">
        <h3 className="text-body font-semibold text-ink tabular-nums">
          {`${total}, claimed on ${formatInstantDay(claim.claimedAt, timeZone)}`}
        </h3>
        <Tag tone={tone}>
          {claim.paidOn === null ? words : `${words} on ${formatDay(claim.paidOn)}`}
        </Tag>
        {claim.status === 'returned' && claim.returnNote !== '' && (
          <p className="max-w-prose whitespace-pre-line text-body text-ink">{claim.returnNote}</p>
        )}
      </div>
      <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
        {claim.lines.map((line) => (
          <li key={line.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
            <span className="min-w-0 text-body text-ink [overflow-wrap:anywhere]">
              {[
                line.quantity === null
                  ? line.kind.name
                  : `${line.kind.name}, ${String(line.quantity)} ${line.kind.unit}${line.quantity === 1 ? '' : 's'}`,
                line.detail,
                formatDay(line.spentOn),
              ]
                .filter((text) => text !== '')
                .join(', ')}
            </span>
            <span className="text-body text-ink tabular-nums">
              {money(line.amountMinor, claim.currency)}
            </span>
          </li>
        ))}
      </ul>
      {(open || attached.form.files.length > 0) && (
        <OwnFiles
          id={claim.id}
          label="Receipts"
          hint="A photo or a PDF of each one. You can add them until we check the claim."
          types={receiptTypes}
          max={MAX_RECEIPTS}
          attached={attached}
          open={open}
        />
      )}
      {open && (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button className="w-full sm:w-auto" onClick={onChange}>
            Change <span className="sr-only">{what}</span>
          </Button>
          <AskFirst
            label="Withdraw"
            about={what}
            title="Withdraw this claim?"
            description={`We will not look at your ${what} any more. You can make a new one.`}
            confirm="Withdraw claim"
            keep="Keep my claim"
            pending={change.pending}
            action={() =>
              change.run(
                () => callApi(withdrawMyClaim, { params: { claimId: claim.id } }),
                `Your ${what} is withdrawn.`,
              )
            }
          />
        </div>
      )}
    </Card>
  );
}

function Claims({ first }: { first: MyClaims }) {
  const timeZone = useTenantTimeZone();
  const change = useChange(first);
  const [editing, setEditing] = useState<MyClaim | 'new' | null>(null);
  const [limit, setLimit] = useState(STEP);
  const { claims, takesExpenses, kinds } = change.data;
  return (
    <>
      <Said said={change.said} />
      {!takesExpenses && (
        <p className="max-w-prose text-body text-ink">You cannot claim expenses here.</p>
      )}
      {takesExpenses && kinds.length > 0 && editing === null && (
        <div>
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            onClick={() => {
              setEditing('new');
            }}
          >
            Make a claim
          </Button>
        </div>
      )}
      {editing !== null && (
        <Block title={editing === 'new' ? 'Your claim' : 'Change this claim'}>
          <ClaimForm
            key={editing === 'new' ? 'new' : editing.id}
            claims={change.data}
            claim={editing === 'new' ? null : editing}
            onSave={(saved) => {
              setEditing(null);
              void change.run(
                () => Promise.resolve(saved),
                'Your claim is sent. Add your receipts to it below. We will check it and show here once it is approved.',
              );
            }}
            onCancel={() => {
              setEditing(null);
            }}
          />
        </Block>
      )}
      {claims.length > 0 && (
        <Block title="Claims so far">
          <ul role="list" className="flex flex-col gap-4">
            {claims.slice(0, limit).map((claim) => (
              <Claim
                key={claim.id}
                claim={claim}
                timeZone={timeZone}
                change={change}
                onChange={() => {
                  setEditing(claim);
                  window.scrollTo({ top: 0 });
                }}
              />
            ))}
          </ul>
          {claims.length > limit && (
            <div>
              <Button
                className="w-full sm:w-auto"
                onClick={() => {
                  setLimit(limit + STEP);
                }}
              >
                Show earlier claims
              </Button>
            </div>
          )}
        </Block>
      )}
    </>
  );
}

function MyExpenses() {
  const { read, retry } = useRead(readClaims);
  return (
    <VolunteerPage
      title="Your expenses"
      intro={<p>Claim back what volunteering cost you, such as travel.</p>}
      read={read}
      retry={retry}
    >
      {(claims) => <Claims first={claims} />}
    </VolunteerPage>
  );
}

export default function ExpensesPage() {
  return (
    <OwnScreen>
      <MyExpenses />
    </OwnScreen>
  );
}
