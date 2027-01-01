// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records money owed: who owes it, why, how much and when it is due. Opened
// from a grant, that grant and its grantee are filled in.

import {
  AccessAdvice,
  Button,
  CurrencyInput,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  Link,
  PageHeader,
  Panel,
  PartyField,
  Select,
  Textarea,
  useCan,
  useLoad,
  useNavigate,
  usePagedList,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { FoundParty } from '@pixel-scientists/ui';
import { currencyName } from '@pixel-scientists/domain/platform';
import type { Currency } from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import { financeMessages } from '../contracts/index.ts';
import type { OwedChoices } from '../contracts/index.ts';
import { draftDue, dueFields, duesOf } from './dates.ts';
import { DatesEditor } from './DatesEditor.tsx';
import { addOwed, loadOwedChoices, loadOwedForm } from './loaders.ts';
import { minorOf, PaymentsScreen, refuse } from './owed-parts.tsx';
import { OWED_PATH, owedPath, PAYMENTS_PATH } from './paths.ts';
import { formatDate, pounds } from './words.ts';

const TITLE = 'Record money owed';

const FIELDS = [
  'payerPartyId',
  'grantId',
  'kindKey',
  'amountMinor',
  'currency',
  'agreedOn',
  'reason',
  'reference',
] as const;

type Loaded = Awaited<ReturnType<typeof loadOwedForm>>;

function OwedForm({ loaded, from }: { loaded: Loaded; from: string }) {
  const today = useTenantToday();
  const navigate = useNavigate();
  const { choices, kinds } = loaded;
  const [payer, setPayer] = useState<FoundParty | null>(choices.payer);
  const [grants, setGrants] = useState<OwedChoices['grants']>(choices.grants);
  const [grantId, setGrantId] = useState(choices.grants.some(({ id }) => id === from) ? from : '');
  const [kindKey, setKindKey] = useState('');
  const grant = grants.find(({ id }) => id === grantId);
  const [picked, setPicked] = useState<Currency>(choices.currencies[0] ?? 'GBP');
  // Money back on a grant is in the grant's own currency.
  const currency = grant?.currency ?? picked;
  const [amount, setAmount] = useState<unknown>(null);
  const [agreedOn, setAgreedOn] = useState<string | null>(today);
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [dates, setDates] = useState([draftDue()]);
  const total = minorOf(amount);
  const kind = kinds.find(({ key }) => key === kindKey);
  const form = useSubmit([...FIELDS, ...dueFields(dates)], async () => {
    if (payer === null) refuse('payerPartyId', financeMessages.owedPayer);
    if (kindKey === '') refuse('kindKey', financeMessages.owedKind);
    const amountMinor = total ?? refuse('amountMinor', financeMessages.owedAmount);
    const made = await addOwed({
      payerPartyId: payer.id,
      grantId: grantId === '' ? null : grantId,
      kindKey,
      amountMinor,
      currency,
      agreedOn: agreedOn ?? '',
      reason,
      reference: reference.trim() === '' ? null : reference,
      dates: duesOf(dates, amountMinor),
    });
    navigate(owedPath(made.id));
  });

  async function choosePayer(next: FoundParty | null) {
    setPayer(next);
    setGrants([]);
    setGrantId('');
    if (next === null) return;
    try {
      const found = await loadOwedChoices({ payer: next.id });
      setGrants(found.grants);
    } catch {
      // The form still works without them: money owed need not come from a grant.
    }
  }

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Who owes it, and why">
        <div className="flex flex-col gap-5">
          <PartyField
            id="payerPartyId"
            label="Owed by"
            party={payer}
            error={form.errorFor('payerPartyId')}
            onChange={(next) => void choosePayer(next)}
          />
          {grants.length > 0 && (
            <FormField
              id="grantId"
              label="The grant it comes from"
              hint={
                grant === undefined
                  ? 'Choose it, and what comes in is recorded on the grant as well.'
                  : `${pounds(grant.paidMinor - grant.repaidMinor, grant.currency)} was paid and has not come back.${
                      grant.owedMinor === 0
                        ? ''
                        : ` ${pounds(grant.owedMinor, grant.currency)} of it is already recorded as owed.`
                    }`
              }
              error={form.errorFor('grantId')}
            >
              <Select
                value={grantId}
                onChange={(event) => {
                  setGrantId(event.currentTarget.value);
                  setAmount(null);
                }}
              >
                <option value="">Not from a grant</option>
                {grants.map((each) => (
                  <option key={each.id} value={each.id}>
                    {each.title}
                    {each.awardedOn === null ? '' : `, awarded ${formatDate(each.awardedOn)}`}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
          <FormField
            id="kindKey"
            label="What kind of money it is"
            {...(kind === undefined || kind.about === '' ? {} : { hint: kind.about })}
            error={form.errorFor('kindKey')}
            className="w-80 max-w-full"
          >
            <Select
              value={kindKey}
              onChange={(event) => {
                setKindKey(event.currentTarget.value);
              }}
            >
              <option value="" disabled>
                Choose one
              </option>
              {kinds.map((each) => (
                <option key={each.key} value={each.key}>
                  {each.label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            id="reason"
            label="Why it is owed"
            hint="For your own records. It never goes in a reminder."
            error={form.errorFor('reason')}
          >
            <Textarea
              rows={3}
              value={reason}
              onChange={(event) => {
                setReason(event.currentTarget.value);
              }}
            />
          </FormField>
        </div>
      </Panel>
      <Panel title="How much, and when">
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-start gap-4">
            <FormField
              id="amountMinor"
              label="Amount owed"
              error={form.errorFor('amountMinor')}
              className="w-52"
            >
              <CurrencyInput
                key={`${currency}-${grantId}`}
                value={amount}
                onChange={setAmount}
                currency={currency}
              />
            </FormField>
            {grant === undefined && choices.currencies.length > 1 && (
              <FormField id="currency" label="Currency" error={form.errorFor('currency')}>
                <Select
                  value={picked}
                  onChange={(event) => {
                    setPicked(event.currentTarget.value as Currency);
                    setAmount(null);
                  }}
                >
                  {choices.currencies.map((each) => (
                    <option key={each} value={each}>
                      {currencyName(each)}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
          </div>
          <DateInput
            id="agreedOn"
            legend="When it was agreed"
            value={agreedOn ?? ''}
            error={form.errorFor('agreedOn')}
            onChange={setAgreedOn}
          />
          <DatesEditor
            dates={dates}
            onChange={setDates}
            total={total}
            currency={currency}
            form={form}
          />
          <FormField
            id="reference"
            label="Your reference"
            optional
            hint="Whoever pays quotes it. Leave it empty and it gets the next number."
            error={form.errorFor('reference')}
            className="w-80 max-w-full"
          >
            <Input
              value={reference}
              autoComplete="off"
              maxLength={60}
              onChange={(event) => {
                setReference(event.currentTarget.value);
              }}
            />
          </FormField>
        </div>
      </Panel>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Record it
        </Button>
        <Link to={OWED_PATH}>Cancel</Link>
      </div>
    </form>
  );
}

export default function OwedFormPage() {
  const from = usePagedList().value('grant');
  const { state, retry } = useLoad(loadOwedForm, from);
  const canManage = useCan('finance.owed.manage');
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="This records what someone has agreed to pay you. It does not send them anything: you can do that from its page."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Money owed to you', to: OWED_PATH },
          { label: TITLE },
        ]}
      />
      {canManage ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <OwedForm loaded={loaded} from={from} />}
        </WhenLoaded>
      ) : (
        <div className="flex flex-col gap-2 text-body text-muted">
          <p>You can see money owed and not record it.</p>
          <AccessAdvice>Ask an administrator if you need to.</AccessAdvice>
        </div>
      )}
    </PaymentsScreen>
  );
}
