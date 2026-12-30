// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Checkbox,
  CheckboxGroup,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  Link,
  PageHeader,
  Panel,
  PartyField,
  RadioGroup,
  refuse,
  Select,
  Textarea,
  useCan,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { FoundParty } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { currencyName } from '@pixel-scientists/domain/platform';
import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  fundsMessages,
  fundUseLabels,
  fundUses,
  isBound,
  treatmentHints,
} from '../contracts/index.ts';
import type { FundInput, FundUse } from '../contracts/index.ts';
import { loadFundForm, saveFund } from './loaders.ts';
import { FundsScreen, useParam } from './parts.tsx';
import { fundPath, FUNDS_PATH, SETTINGS_PATH } from './paths.ts';

const FIELDS = [
  'name',
  'code',
  'typeKey',
  'currency',
  'restriction',
  'description',
  'donorId',
  'uses',
  'programmeIds',
  'askDonor',
  'spendFrom',
  'spendBy',
  'keepsCapital',
  'giftsToCapital',
  'giftsToCapitalFrom',
];

/** A choice of its own to tick, with what it does under it. */
function Tick({
  id,
  label,
  hint,
  checked,
  onChange,
  error,
}: {
  id: string;
  label: string;
  hint: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error: string | undefined;
}) {
  return (
    <div className={error === undefined ? undefined : 'border-l-4 border-danger pl-3'}>
      <Checkbox
        id={id}
        label={label}
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby={error === undefined ? `${id}-hint` : `${id}-hint ${id}-error`}
      />
      <p id={`${id}-hint`} className="ps-7 text-body text-muted">
        {hint}
      </p>
      {error !== undefined && (
        <p id={`${id}-error`} className="ps-7 text-body font-medium text-danger">
          <span className="sr-only">Error:</span> {error}
        </p>
      )}
    </div>
  );
}

function FundForm({ loaded }: { loaded: Awaited<ReturnType<typeof loadFundForm>> }) {
  const { choices, fund } = loaded;
  const navigate = useNavigate();
  const [name, setName] = useState(fund?.name ?? '');
  const [code, setCode] = useState(fund?.code ?? '');
  const [typeKey, setTypeKey] = useState(fund?.type.key ?? choices.types[0]?.key ?? '');
  const [currency, setCurrency] = useState(fund?.currency ?? choices.currencies[0] ?? 'GBP');
  const [restriction, setRestriction] = useState(fund?.restriction ?? '');
  const [description, setDescription] = useState(fund?.description ?? '');
  const [donor, setDonor] = useState<FoundParty | null>(fund?.donor ?? null);
  const [uses, setUses] = useState<string[]>(fund?.uses ?? [...fundUses]);
  const [programmeIds, setProgrammeIds] = useState<string[]>(
    fund?.programmes.map((programme) => programme.id) ?? [],
  );
  const [spendFrom, setSpendFrom] = useState(fund?.spendFrom ?? null);
  const [spendBy, setSpendBy] = useState(fund?.spendBy ?? null);
  /** Null until the person chooses, so that a new fund goes by its type. */
  const [capitalChosen, setCapitalChosen] = useState(fund?.keepsCapital ?? null);
  const [gifts, setGifts] = useState(fund?.giftsToCapital ?? false);
  /** The gifts a change to it covers: those from a day, or every one the fund has had. */
  const [giftsCovered, setGiftsCovered] = useState('from');
  const [giftsFrom, setGiftsFrom] = useState<string | null>(null);
  const lastChange = fund?.giftsToCapitalChangedOn.at(-1) ?? null;
  const [giftsSince, setGiftsSince] = useState(lastChange);
  const [askDonor, setAskDonor] = useState(fund?.askDonor ?? false);

  // An archived type stays on the fund that has it, and is offered to no other.
  const types =
    fund === null || choices.types.some((type) => type.key === fund.type.key)
      ? choices.types
      : [...choices.types, { ...fund.type, description: '', archived: true }];
  const type = types.find((each) => each.key === typeKey);
  const bound = type !== undefined && isBound(type.treatment);
  const keepsCapital = capitalChosen ?? type?.treatment === 'endowment';
  const giftsToCapital = keepsCapital && gifts;
  const giftsChange = fund !== null && keepsCapital && giftsToCapital !== fund.giftsToCapital;
  /** The last change has a first day, which may have been entered wrongly. */
  const hasDay = keepsCapital && !giftsChange && lastChange !== null;

  const opened = useOpened(fund);
  const form = useSubmit(FIELDS, async () => {
    const fromDay = giftsChange && giftsCovered === 'from';
    if (fromDay && giftsFrom === null) refuse('giftsToCapitalFrom', fundsMessages.giftsFrom);
    if (hasDay && giftsSince === null) refuse('giftsToCapitalFrom', fundsMessages.giftsSince);
    const body: FundInput = {
      name,
      code: code.trim() === '' ? null : code,
      typeKey,
      currency,
      description,
      restriction,
      donorId: donor?.id ?? null,
      uses: uses as FundUse[],
      programmeIds,
      spendFrom,
      spendBy,
      keepsCapital,
      giftsToCapital,
      giftsToCapitalFrom: fromDay ? giftsFrom : hasDay ? giftsSince : null,
      askDonor,
    };
    const saved = await opened((options) => saveFund(fund?.id ?? null, body, options));
    navigate(fundPath(saved.id));
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The fund">
        <div className="flex flex-col gap-5">
          <FormField id="name" label="Name" error={form.errorFor('name')}>
            <Input
              value={name}
              onChange={(event) => {
                setName(event.currentTarget.value);
              }}
            />
          </FormField>
          <FormField
            id="typeKey"
            label="Type"
            hint={
              type === undefined ? undefined : type.description || treatmentHints[type.treatment]
            }
            error={form.errorFor('typeKey')}
          >
            <Select
              value={typeKey}
              onChange={(event) => {
                setTypeKey(event.currentTarget.value);
              }}
            >
              {types.map((each) => (
                <option key={each.key} value={each.key}>
                  {each.label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            id="code"
            label="Code in your accounts"
            optional
            hint="What your finance system knows this fund by."
            error={form.errorFor('code')}
          >
            <Input
              value={code}
              autoComplete="off"
              className="max-w-64"
              onChange={(event) => {
                setCode(event.currentTarget.value);
              }}
            />
          </FormField>
          <FormField
            id="currency"
            label="Currency"
            hint="It stays as it is once the fund has a budget or anything draws on it."
            error={form.errorFor('currency')}
          >
            <Select
              value={currency}
              onChange={(event) => {
                setCurrency(event.currentTarget.value as typeof currency);
              }}
            >
              {[...new Set([currency, ...choices.currencies])].map((each) => (
                <option key={each} value={each}>
                  {currencyName(each)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            id="description"
            label="Description"
            optional
            hint="For your colleagues. Leave out names and personal details."
            error={form.errorFor('description')}
          >
            <Textarea
              rows={3}
              value={description}
              onChange={(event) => {
                setDescription(event.currentTarget.value);
              }}
            />
          </FormField>
        </div>
      </Panel>
      <Panel title="What it may be spent on">
        <div className="flex flex-col gap-5">
          <FormField
            id="restriction"
            label={bound ? 'What the donor asked for' : 'What it is set aside for'}
            optional={!bound}
            hint={`In the words of the gift or the decision. It shows at the top of the fund's page and beside everything that draws on it, and it is printed on ${bound ? "the donor's statement" : 'any statement of the fund'}. Leave out names and personal details.`}
            error={form.errorFor('restriction')}
          >
            <Textarea
              rows={5}
              value={restriction}
              onChange={(event) => {
                setRestriction(event.currentTarget.value);
              }}
            />
          </FormField>
          <PartyField
            id="donorId"
            label="Donor"
            optional
            hint="Search the shared record for the person or organisation that gave it."
            party={donor}
            onChange={setDonor}
            error={form.errorFor('donorId')}
          />
          <Tick
            id="askDonor"
            label="Ask the donor about each award"
            hint="Whoever chooses this fund for a grant is warned if nothing is recorded from the donor. You record what they say: they do not sign in."
            checked={askDonor}
            onChange={setAskDonor}
            error={form.errorFor('askDonor')}
          />
          <CheckboxGroup
            id="uses"
            name="uses"
            legend="It may pay for"
            values={uses}
            onValuesChange={setUses}
            options={fundUses.map((use) => ({ value: use, label: fundUseLabels[use] }))}
            error={form.errorFor('uses')}
          />
          {choices.programmes.length > 0 && (
            <CheckboxGroup
              id="programmeIds"
              name="programmeIds"
              legend="Only for these programmes"
              hint="Tick none and it may pay for any programme."
              values={programmeIds}
              onValuesChange={setProgrammeIds}
              options={choices.programmes.map((programme) => ({
                value: programme.id,
                label: programme.title,
              }))}
              error={form.errorFor('programmeIds')}
            />
          )}
          <DateInput
            id="spendFrom"
            legend="First day it may be spent (optional)"
            value={spendFrom ?? ''}
            onChange={setSpendFrom}
            error={form.errorFor('spendFrom')}
          />
          <DateInput
            id="spendBy"
            legend="Last day it may be spent (optional)"
            hint="You are told as this day comes up."
            value={spendBy ?? ''}
            onChange={setSpendBy}
            error={form.errorFor('spendBy')}
          />
          <p className="text-body text-muted">
            An award or a project that breaks one of these limits is not stopped. Whoever chooses
            its funds sees what is wrong and has to say why they are going ahead, and both stay on
            the record.
          </p>
        </div>
      </Panel>
      <Panel title="Capital">
        <div className="flex flex-col gap-5">
          <Tick
            id="keepsCapital"
            label="Part of this fund is capital"
            hint={
              fund !== null && fund.keepsCapital && !keepsCapital
                ? `Without it, statements for past days show no capital.${lastChange === null ? '' : ' Fairfold also forgets the days gifts began or stopped adding to it.'}`
                : 'It is kept or invested, and not spent. Fairfold shows it apart from what may be spent.'
            }
            checked={keepsCapital}
            onChange={setCapitalChosen}
            error={form.errorFor('keepsCapital')}
          />
          {keepsCapital && (
            <Tick
              id="giftsToCapital"
              label="Gifts and Gift Aid add to the capital"
              hint="Leave it without a tick if they may be spent."
              checked={giftsToCapital}
              onChange={setGifts}
              error={form.errorFor('giftsToCapital')}
            />
          )}
          {giftsChange && (
            <RadioGroup
              id="giftsCovered"
              name="giftsCovered"
              legend="Which gifts does this change cover?"
              value={giftsCovered}
              onValueChange={setGiftsCovered}
              options={[
                {
                  value: 'from',
                  label: 'Those that reach the bank from a day you choose',
                  hint: 'Earlier gifts, their Gift Aid, and statements for the days before it, stay as they are.',
                },
                {
                  value: 'every',
                  label: 'Every gift the fund has had',
                  hint: `They all move ${giftsToCapital ? 'into' : 'out of'} the capital, and statements for past days change too.`,
                },
              ]}
            />
          )}
          {hasDay && (
            <DateInput
              id="giftsToCapitalFrom"
              legend={
                giftsToCapital
                  ? 'First day gifts add to the capital'
                  : 'First day gifts stop adding to the capital'
              }
              hint="Change it only if it was entered wrongly. Statements for the days between the two change."
              value={giftsSince ?? ''}
              onChange={setGiftsSince}
              error={form.errorFor('giftsToCapitalFrom')}
            />
          )}
          {giftsChange && giftsCovered === 'from' && (
            <DateInput
              id="giftsToCapitalFrom"
              legend="First day the change covers"
              value={giftsFrom ?? ''}
              onChange={setGiftsFrom}
              error={form.errorFor('giftsToCapitalFrom')}
            />
          )}
        </div>
      </Panel>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {fund === null ? 'Add fund' : 'Save fund'}
        </Button>
        <Link to={fund === null ? FUNDS_PATH : fundPath(fund.id)}>Cancel</Link>
        <Link to={SETTINGS_PATH}>Change the types of fund</Link>
      </div>
    </form>
  );
}

/** Adds a fund, or changes one. */
export default function FundFormPage() {
  const fundId = useParam('fundId');
  const title = fundId === '' ? 'Add a fund' : 'Change a fund';
  const { state, retry } = useLoad(loadFundForm, fundId);
  const canManage = useCan('funds.funds.manage');
  return (
    <FundsScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Fund Accounting', to: FUNDS_PATH },
          ...(fundId === '' ? [] : [{ label: 'Fund', to: fundPath(fundId) }]),
          { label: title },
        ]}
      />
      {canManage ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <FundForm key={fundId} loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <p className="text-body text-muted">
          You can view funds and not change them. Ask an administrator if you need to.
        </p>
      )}
    </FundsScreen>
  );
}
