// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One payee's bank details, newest first. Details are entered by one member
// and approved by another, who records how they checked them with the payee;
// approved details wait out a cooling-off period before payments use them.
// Only the last four characters of an account number or IBAN show here. The
// whole details come from the reveal route, on request, and each look is
// recorded. An account is in the UK, has an IBAN, or is elsewhere with its
// bank's BIC (migration 0322).

import {
  Button,
  ErrorSummary,
  FormField,
  formatTime,
  formText,
  Input,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  Select,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useParams,
  useSession,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { SummaryItem, TagTone } from '@pixel-scientists/ui';
import { ConfirmDialog } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';

import { countryChoices } from '@pixel-scientists/party/contracts';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  bankAccountKinds,
  bankDetailsStatuses,
  closeReasons,
  copResults,
  verificationMethods,
} from '../contracts/index.ts';
import type {
  BankAccountKind,
  BankDetailsInput,
  BankDetailsList,
  BankDetailsReveal,
  BankDetailsStatus,
  BankDetailsVersion,
  ReferenceAnswer,
} from '../contracts/index.ts';
import {
  approveDetails,
  loadBankDetails,
  loadPayeeReference,
  proposeDetails,
  rejectDetails,
  revealDetails,
  stopDetails,
  withdrawDetails,
} from './loaders.ts';
import { PayeeHistory } from './History.tsx';
import { PAYEES_PATH, PAYMENTS_PATH } from './paths.ts';
import { PaymentsMadePanel } from './PaymentsMade.tsx';
import { ReferenceEditor } from './Reference.tsx';
import { ChoiceForm, Said } from './Said.tsx';
import { useAction } from './useAction.ts';
import type { Action } from './useAction.ts';
import { useStepUp } from './useStepUp.tsx';
import type { StepUp } from './useStepUp.tsx';
import { ending } from './words.ts';

const tones = {
  proposed: 'warning',
  cooling_off: 'info',
  active: 'success',
  replaced: 'neutral',
  rejected: 'neutral',
  withdrawn: 'neutral',
} as const satisfies Record<BankDetailsStatus, TagTone>;

/** Details the payee is paid to, or will be once approved or cooled off. */
const inUseStatuses: ReadonlySet<BankDetailsStatus> = new Set([
  'proposed',
  'cooling_off',
  'active',
]);

interface Shared {
  /** Reads the payee's details again after a change, without leaving the page. */
  refresh: () => Promise<void>;
  action: Action;
  stepUp: StepUp;
}

const fields = [
  'kind',
  'accountName',
  'sortCode',
  'accountNumber',
  'rollNumber',
  'iban',
  'country',
  'bic',
  'bankCode',
] as const;

const kindHints: Record<BankAccountKind, string> = {
  uk: 'A sort code and account number.',
  iban: 'Most of Europe, the Middle East and some other countries.',
  international:
    'An account number and the bank’s BIC (SWIFT code), such as in the US, Africa or Asia.',
};

/** The country's name in the reader's words, or its code where it has none. */
export function countryName(code: string): string {
  return new Intl.DisplayNames(LANGUAGE, { type: 'region' }).of(code) ?? code;
}

/** What the form holds, as the API takes it, for the kind of account chosen. */
function detailsOf(kind: BankAccountKind, data: FormData): BankDetailsInput {
  const accountName = formText(data, 'accountName');
  switch (kind) {
    case 'uk':
      return {
        kind,
        accountName,
        sortCode: formText(data, 'sortCode'),
        accountNumber: formText(data, 'accountNumber'),
        rollNumber: formText(data, 'rollNumber'),
      };
    case 'iban':
      return { kind, accountName, iban: formText(data, 'iban'), bic: formText(data, 'bic') };
    case 'international':
      return {
        kind,
        accountName,
        country: formText(data, 'country'),
        bic: formText(data, 'bic'),
        accountNumber: formText(data, 'accountNumber'),
        bankCode: formText(data, 'bankCode'),
      };
  }
}

const warning =
  'Take the details from the payee, not from a message asking you to change them. You cannot approve details you entered, or approve a payment run that pays them.';

/**
 * Enters a new version of the payee's details, which then waits for someone
 * else to approve it. Where the payee already has details in use or waiting
 * (#302), the form stays folded behind a button: changing where money goes is
 * rare, and it is the step fraud aims at.
 */
function EnterDetails({
  partyId,
  refresh,
  action,
  stepUp,
  inUse,
}: Shared & { partyId: string; inUse: boolean }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState<BankAccountKind>('uk');
  const [opened, setOpened] = useState(false);
  const openRef = useRef<HTMLButtonElement>(null);
  // Focus follows the fold when the member moves it: into the form, or back to its button.
  const focusNext = useRef(false);
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    if (opened) formRef.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
    else openRef.current?.focus();
  }, [opened]);
  const fold = (open: boolean) => {
    focusNext.current = true;
    setOpened(open);
  };
  const form = useSubmit(fields, async (data) => {
    const saved = await stepUp.run(() => proposeDetails(partyId, detailsOf(kind, data)));
    if (saved === null) return;
    formRef.current?.reset();
    setOpened(false);
    await refresh();
    action.say(
      'Bank details saved. Someone else now checks them with the payee and approves them.',
    );
  });
  if (inUse && !opened) {
    return (
      <Panel title="Change bank details">
        <div className="flex flex-col items-start gap-4">
          <p className="text-body text-muted">{warning}</p>
          <Button
            ref={openRef}
            onClick={() => {
              fold(true);
            }}
          >
            Enter new bank details
          </Button>
        </div>
      </Panel>
    );
  }
  return (
    <Panel title="Enter new bank details">
      <form ref={formRef} noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <p className="text-body text-muted">{warning}</p>
        <RadioGroup
          id="kind"
          legend="Where is the account?"
          name="kind"
          value={kind}
          onValueChange={(value) => {
            setKind(value as BankAccountKind);
          }}
          options={(Object.keys(bankAccountKinds) as BankAccountKind[]).map((value) => ({
            value,
            label: bankAccountKinds[value],
            hint: kindHints[value],
          }))}
          error={form.errorFor('kind')}
        />
        <FormField
          id="accountName"
          label="Name on the account"
          error={form.errorFor('accountName')}
          className="max-w-md"
        >
          <Input name="accountName" autoComplete="off" maxLength={140} />
        </FormField>
        {kind === 'uk' && (
          <>
            <FormField
              id="sortCode"
              label="Sort code"
              hint="6 digits, such as 12-34-56."
              error={form.errorFor('sortCode')}
              className="w-64"
            >
              <Input name="sortCode" inputMode="numeric" autoComplete="off" />
            </FormField>
            <FormField
              id="accountNumber"
              label="Account number"
              hint="8 digits."
              error={form.errorFor('accountNumber')}
              className="w-48"
            >
              <Input name="accountNumber" inputMode="numeric" autoComplete="off" />
            </FormField>
            <FormField
              id="rollNumber"
              label="Building society roll number (optional)"
              error={form.errorFor('rollNumber')}
              className="w-64"
            >
              <Input name="rollNumber" autoComplete="off" />
            </FormField>
          </>
        )}
        {kind === 'iban' && (
          <>
            <FormField
              id="iban"
              label="IBAN"
              hint="Up to 34 letters and numbers, starting with the country, such as DE89 3704 0044 0532 0130 00."
              error={form.errorFor('iban')}
              className="max-w-md"
            >
              <Input name="iban" autoComplete="off" spellCheck={false} />
            </FormField>
            <FormField
              id="bic"
              label="BIC or SWIFT code (optional)"
              hint="8 or 11 letters and numbers. Your bank may need it to pay outside Europe."
              error={form.errorFor('bic')}
              className="w-64"
            >
              <Input name="bic" autoComplete="off" spellCheck={false} />
            </FormField>
          </>
        )}
        {kind === 'international' && (
          <>
            <FormField
              id="country"
              label="Country the bank is in"
              error={form.errorFor('country')}
              className="max-w-md"
            >
              <Select name="country" defaultValue="">
                <option value="" disabled>
                  Choose a country
                </option>
                {countryChoices()
                  .filter(({ code }) => code !== 'GB')
                  .map(({ code, name }) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
              </Select>
            </FormField>
            <FormField
              id="bic"
              label="BIC or SWIFT code"
              hint="8 or 11 letters and numbers, such as CHASUS33."
              error={form.errorFor('bic')}
              className="w-64"
            >
              <Input name="bic" autoComplete="off" spellCheck={false} />
            </FormField>
            <FormField
              id="accountNumber"
              label="Account number"
              hint="Up to 34 letters and numbers."
              error={form.errorFor('accountNumber')}
              className="max-w-md"
            >
              <Input name="accountNumber" autoComplete="off" spellCheck={false} />
            </FormField>
            <FormField
              id="bankCode"
              label="Bank code (optional)"
              hint="Where the country uses one: a routing number in the US, an IFSC in India, a BSB in Australia, a transit number in Canada."
              error={form.errorFor('bankCode')}
              className="w-64"
            >
              <Input name="bankCode" autoComplete="off" spellCheck={false} />
            </FormField>
          </>
        )}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save bank details
          </Button>
          {inUse && (
            <Button
              onClick={() => {
                formRef.current?.reset();
                fold(false);
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      </form>
    </Panel>
  );
}

/** The whole details, shown only after the member asks, and hidden again when they are done. */
function Reveal({ version, action }: { version: BankDetailsVersion; action: Action }) {
  const [shown, setShown] = useState<BankDetailsReveal | null>(null);
  if (shown === null) {
    return (
      <div>
        <Button
          variant="secondary"
          onClick={() =>
            void action.run(
              () => revealDetails(version.id),
              (details) => {
                setShown(details);
                return 'Full bank details shown. This look is recorded.';
              },
            )
          }
        >
          Show the full details{' '}
          <span className="sr-only">
            of the account {ending(version.accountLast4).toLowerCase()}
          </span>
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-divider p-3.5">
      <SummaryList
        items={[
          { term: 'Name on the account', value: shown.accountName },
          ...(shown.kind === 'uk' ? [] : [{ term: 'Country', value: countryName(shown.country) }]),
          ...(shown.sortCode === '' ? [] : [{ term: 'Sort code', value: shown.sortCode }]),
          ...(shown.iban === '' ? [] : [{ term: 'IBAN', value: shown.iban }]),
          ...(shown.accountNumber === ''
            ? []
            : [{ term: 'Account number', value: shown.accountNumber }]),
          ...(shown.bic === '' ? [] : [{ term: 'BIC or SWIFT code', value: shown.bic }]),
          ...(shown.bankCode === '' ? [] : [{ term: 'Bank code', value: shown.bankCode }]),
          ...(shown.rollNumber === '' ? [] : [{ term: 'Roll number', value: shown.rollNumber }]),
        ]}
      />
      <div>
        <Button
          variant="quiet"
          onClick={() => {
            setShown(null);
          }}
        >
          Hide the full details
        </Button>
      </div>
    </div>
  );
}

/** A name as the check reads it: without capitals, spaces, marks or how a company is ended. */
const plainName = (name: string): string =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replaceAll(/\p{M}/gu, '')
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .replaceAll(/\blimited\b/g, 'ltd')
    .replaceAll(' ', '');

function Version({
  version,
  payeeName,
  refresh,
  action,
  stepUp,
}: Shared & { version: BankDetailsVersion; payeeName: string }) {
  const { state } = useSession();
  const me = state.status === 'ready' ? state.session.activeMembership?.id : undefined;
  const canPropose = useCan('finance.bank_details.propose');
  const canApprove = useCan('finance.bank_details.approve');
  const canReveal = useCan('finance.bank_details.reveal');
  const canSeeName = useCan('finance.account_names.read');
  const { status } = version;
  const [stopping, setStopping] = useState<keyof typeof closeReasons | null>(null);

  const change = (send: () => Promise<unknown>, said: string) => async (): Promise<void> => {
    if ((await stepUp.run(send)) === null) return;
    await refresh();
    action.say(said);
  };

  const { accountName } = version;
  const namesDiffer = accountName !== null && plainName(accountName) !== plainName(payeeName);
  const facts: SummaryItem[] = [
    ...(accountName === null ? [] : [{ term: 'Name on the account', value: accountName }]),
    ...(version.kind === 'uk'
      ? []
      : [
          { term: 'Kind of account', value: bankAccountKinds[version.kind] },
          { term: 'Country', value: countryName(version.country) },
        ]),
    ...(version.bic === null ? [] : [{ term: 'BIC or SWIFT code', value: version.bic }]),
    { term: 'Entered', value: formatTime(version.proposedAt) },
    ...(version.approvedAt === null
      ? []
      : [{ term: 'Approved', value: formatTime(version.approvedAt) }]),
    ...(status === 'cooling_off' && version.activeFrom !== null
      ? [{ term: 'Payments can use them from', value: formatTime(version.activeFrom) }]
      : []),
    ...(version.kind === 'uk'
      ? [{ term: 'Name check with the bank', value: copResults[version.copResult] }]
      : []),
    {
      term: 'Checked with the payee',
      value:
        version.verifiedBy.length === 0
          ? 'Not yet'
          : `By ${String(version.verifiedBy.length)} ${version.verifiedBy.length === 1 ? 'person' : 'people'}`,
    },
    ...(version.approval === null || status !== 'proposed'
      ? []
      : [
          {
            term: 'Approvals',
            value: `${String(version.approval.approvals)} of ${String(version.approval.requiredApprovals)}`,
          },
        ]),
    ...(version.closeReason === null
      ? []
      : [{ term: 'Why they are not used', value: closeReasons[version.closeReason] }]),
  ];

  return (
    <Panel
      title={
        version.accountLast4 === null
          ? 'Deleted details'
          : `Account ${ending(version.accountLast4).toLowerCase()}`
      }
      headingLevel="h3"
      actions={<Tag tone={tones[status]}>{bankDetailsStatuses[status]}</Tag>}
    >
      <div className="flex flex-col gap-4">
        {version.sameDetailsElsewhere && status !== 'rejected' && status !== 'withdrawn' && (
          <Notice tone="warning" title="Another payee has used this account">
            The same account is, or was, on record for a different payee. That can be innocent, and
            it can be a sign of fraud. Find out which before these details are used.
          </Notice>
        )}
        {namesDiffer && (
          <Notice tone="warning" title="The name on the account is not the payee’s name">
            The account is in the name {accountName}, and the payee is {payeeName}. Ask the payee
            why before you approve these details.
          </Notice>
        )}
        <SummaryList items={facts} />
        {canReveal && version.accountLast4 !== null && <Reveal version={version} action={action} />}
        {status === 'proposed' && canApprove && version.approval?.canDecide === true && (
          <>
            {!canSeeName && (
              <Notice tone="info" title="Your role does not show the name on the account">
                Nobody has compared it with the payee’s name for you. Ask somebody whose role shows
                it, or ask an administrator to add it to yours.
              </Notice>
            )}
            <p className="text-body text-ink">
              Fairfold does not tell the payee that their bank details are changing. Ring them on a
              number you already held before you approve, so that they can say if they did not ask
              for this.
            </p>
            <ChoiceForm
              label="How did you check these details with the payee?"
              hint="Use contact details you already held, never ones that came with the request to change."
              options={verificationMethods}
              required="Choose how you checked these details with the payee."
              submit="Approve these details"
              variant="primary"
              act={(method) =>
                change(
                  () => approveDetails(version.id, method),
                  'Bank details approved. Payments can use them once the waiting period is over.',
                )()
              }
            />
            <ChoiceForm
              label="Or reject them, with a reason"
              options={closeReasons}
              required="Choose why you are rejecting these details."
              submit="Reject these details"
              act={(reason) =>
                change(() => rejectDetails(version.id, reason), 'Bank details rejected.')()
              }
            />
          </>
        )}
        {status === 'proposed' && canApprove && version.approval?.canDecide !== true && (
          <p className="text-body text-muted">
            {version.approval?.needsAuthority === true
              ? 'These details need the approval of someone who holds the delegated authority for bank details, which you do not.'
              : 'These details are waiting for another approver: you entered them, or you have already approved them.'}
          </p>
        )}
        {status === 'proposed' && canPropose && version.proposedBy === me && (
          <ChoiceForm
            label="Withdraw these details, with a reason"
            options={closeReasons}
            required="Choose why you are withdrawing these details."
            submit="Withdraw these details"
            act={(reason) =>
              change(() => withdrawDetails(version.id, reason), 'Bank details withdrawn.')()
            }
          />
        )}
        {(status === 'cooling_off' || status === 'active') && canApprove && (
          <ChoiceForm
            label="Stop these details being used, with a reason"
            hint={
              status === 'active'
                ? 'Payments to this payee then wait until new details are approved and their waiting period is over. If a payment to them has already gone to your bank, speak to the bank.'
                : 'Payments to this payee then wait until new details are approved.'
            }
            options={closeReasons}
            required="Choose why these details should not be used."
            submit="Stop using these details"
            act={(reason) => {
              setStopping(reason);
              return Promise.resolve();
            }}
          />
        )}
        {stopping !== null && (
          <ConfirmDialog
            title={`Stop using the account ${ending(version.accountLast4).toLowerCase()}?`}
            description="Payments to this payee wait from now on. To pay them again, someone enters new details, others approve them, and their waiting period passes."
            submit="Stop using them"
            tone="danger"
            paused={stepUp.asking}
            action={async () => {
              await change(
                () => stopDetails(version.id, stopping),
                'These bank details will not be used for payments.',
              )();
              setStopping(null);
            }}
            onClose={() => {
              setStopping(null);
            }}
          />
        )}
      </div>
    </Panel>
  );
}

/** The payee's finance system reference, such as a supplier number. */
function PayeeReference({ partyId }: { partyId: string }) {
  const { state, retry } = useLoad(loadPayeeReference, partyId);
  const [saved, setSaved] = useState<ReferenceAnswer | null>(null);
  return (
    <Panel title="Finance system reference">
      <WhenLoaded state={state} label="Loading the reference" retry={retry}>
        {(loaded) => (
          <div className="flex flex-col gap-2">
            <p className="text-body text-muted">
              The code your finance system knows this payee by, such as a supplier number. The
              ledger export puts it beside each payment.
            </p>
            <ReferenceEditor
              subject="payee"
              subjectId={partyId}
              saved={saved ?? loaded}
              label="this payee"
              onSaved={setSaved}
            />
          </div>
        )}
      </WhenLoaded>
    </Panel>
  );
}

function Details({ loaded }: { loaded: BankDetailsList }) {
  const [list, setList] = useState(loaded);
  const canPropose = useCan('finance.bank_details.propose');
  const canSeePayments = useCan('finance.payments.read');
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const refresh = async () => {
    setList(await loadBankDetails(list.payeePartyId));
  };
  const shared = { refresh, action, stepUp };
  return (
    <>
      <PageHeader
        title={list.payeeName}
        description="This payee's bank details, newest first. Only the last four characters of an account number or IBAN are shown."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Payees', to: PAYEES_PATH },
          { label: list.payeeName },
        ]}
      />
      <Said action={action} />
      <section aria-labelledby="payee-details" className="flex flex-col gap-4">
        <h2 id="payee-details" className="text-heading font-semibold text-ink">
          Bank details
        </h2>
        {list.versions.length === 0 ? (
          <p className="text-body text-muted">
            No bank details yet. This payee cannot be paid until details are entered and approved.
          </p>
        ) : (
          list.versions.map((version) => (
            <Version key={version.id} version={version} payeeName={list.payeeName} {...shared} />
          ))
        )}
      </section>
      {canPropose && (
        <EnterDetails
          partyId={list.payeePartyId}
          inUse={list.versions.some(({ status }) => inUseStatuses.has(status))}
          {...shared}
        />
      )}
      {canSeePayments && <PaymentsMadePanel partyId={list.payeePartyId} name={list.payeeName} />}
      <PayeeReference partyId={list.payeePartyId} />
      <PayeeHistory partyId={list.payeePartyId} />
      {stepUp.dialog}
    </>
  );
}

export default function PayeePage() {
  const { partyId = '' } = useParams();
  const { state, retry } = useLoad(loadBankDetails, partyId);
  return (
    <div className="flex flex-col gap-stack">
      <WhenLoaded state={state} label="Loading bank details" retry={retry}>
        {(list) => <Details key={list.payeePartyId} loaded={list} />}
      </WhenLoaded>
    </div>
  );
}
