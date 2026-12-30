// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Checkbox,
  ChoiceField,
  DateField,
  EmptyState,
  ErrorSummary,
  FormButtons,
  Notice,
  PageHeader,
  Panel,
  TextField,
  useCan,
  useLoad,
  useNavigate,
  useStepUp,
  useSubmit,
  WhenLoaded,
  wordChoices,
} from '@pixel-scientists/ui';
import { useOpened, useRequestKey } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  fundraisingRefusals,
  isPracticeKey,
  paymentPlatformLabels,
  paymentServiceKeys,
  paymentServices,
} from '../contracts/index.ts';
import type {
  PaymentService,
  PaymentSourceChange,
  PaymentSourceInput,
  PaymentSourceKey,
} from '../contracts/index.ts';
import { changeService, connectService, loadServiceForm } from './loaders.ts';
import { CampaignField, chosen, FundField } from './money-fields.tsx';
import { FundraisingScreen, ReadOnly, useParam } from './parts.tsx';
import { FUNDRAISING_PATH, servicePath, SERVICES_PATH } from './paths.ts';
import { KeyFields } from './payments/KeyFields.tsx';
import { ReceiptsBox } from './payments/ReceiptsBox.tsx';

type Loaded = Awaited<ReturnType<typeof loadServiceForm>>;

const FIELDS = [
  'kind',
  'name',
  'accountName',
  'secret',
  'startOn',
  'methodKey',
  'campaignId',
  'fundId',
];

const emptyKey = (kind: PaymentService): PaymentSourceKey => ({
  accountName: paymentServiceKeys[kind].accountName === null ? null : '',
  secret: '',
  practice: false,
});

function ServiceForm({ loaded: { settings, choices, source } }: { loaded: Loaded }) {
  const navigate = useNavigate();
  const stepUp = useStepUp();
  const requestKey = useRequestKey();
  const opened = useOpened(source);
  const [kind, setKind] = useState<PaymentService>(source?.kind ?? 'stripe');
  const [name, setName] = useState(source?.name ?? '');
  const [key, setKey] = useState(() => emptyKey('stripe'));
  const [startOn, setStartOn] = useState<string | null>(choices.today);
  const methods = wordChoices(settings.words.methods, source?.method);
  const [chosenMethod, setMethodKey] = useState(source?.method.key);
  // The way each service is usually paid through, until somebody says otherwise.
  const usual = [paymentServiceKeys[kind].methodKey, 'platform'].find((method) =>
    methods.some(({ value }) => value === method),
  );
  const methodKey = chosenMethod ?? usual ?? '';
  const [campaignId, setCampaignId] = useState(source?.campaign?.id ?? '');
  const [fundId, setFundId] = useState(source?.fund?.id ?? '');
  const [recordsKnown, setRecordsKnown] = useState(source?.recordsKnown ?? false);
  const [receipts, setReceipts] = useState(source?.receipts ?? false);
  const practice = source?.practice ?? isPracticeKey(kind, key);

  const form = useSubmit(FIELDS, async () => {
    const change: PaymentSourceChange = {
      name,
      methodKey,
      campaignId: chosen(campaignId),
      fundId: chosen(fundId),
      recordsKnown: recordsKnown && !practice,
      receipts: receipts && !practice,
    };
    const saved = await stepUp.run(() => {
      if (source !== null) {
        return opened((options) => changeService(source.id, change, options));
      }
      const body: PaymentSourceInput = { ...change, ...key, kind, startOn: startOn ?? '' };
      return connectService(body, requestKey(body));
    });
    if (saved !== null) navigate(servicePath(saved.id));
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The account">
        <div className="flex flex-col gap-5">
          {source === null && (
            <ChoiceField
              form={form}
              id="kind"
              label="Service"
              value={kind}
              onChange={(value) => {
                setKind(value as PaymentService);
                setKey(emptyKey(value as PaymentService));
              }}
              options={paymentServices.map((each) => ({
                value: each,
                label: paymentPlatformLabels[each],
              }))}
            />
          )}
          <TextField
            form={form}
            id="name"
            label="Name"
            hint="What your team calls this account, such as Website donations."
            value={name}
            onChange={setName}
          />
          {source === null && (
            <>
              <KeyFields kind={kind} value={key} onChange={setKey} form={form} asksPractice />
              <DateField
                form={form}
                id="startOn"
                label="Read payments from"
                hint="If you have recorded gifts from it by hand, choose the day after the last one."
                value={startOn}
                onChange={setStartOn}
              />
            </>
          )}
        </div>
      </Panel>
      <Panel title="The gifts it makes">
        <div className="flex flex-col gap-5">
          <ChoiceField
            form={form}
            id="methodKey"
            label="How they were paid"
            value={methodKey}
            onChange={setMethodKey}
            options={methods}
            none="Choose how"
          />
          <CampaignField
            form={form}
            choices={choices}
            current={source?.campaign ?? null}
            currency={choices.base}
            hint="Only if everything paid through this account is for one campaign."
            value={campaignId}
            onChange={(value) => {
              setCampaignId(value);
              const campaign = choices.campaigns.find(({ id }) => id === value);
              if (fundId === '') setFundId(campaign?.fundId ?? '');
            }}
          />
          <FundField
            form={form}
            choices={choices}
            current={source?.fund ?? null}
            value={fundId}
            onChange={setFundId}
          />
          {practice ? (
            <p className="max-w-prose text-body text-muted">
              Payments from a practice account never become gifts. They show under Payments, so you
              can see that the connection works.
            </p>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <Checkbox
                  id="recordsKnown"
                  label="Record a payment by itself when we already know the donor"
                  checked={recordsKnown}
                  onCheckedChange={setRecordsKnown}
                />
                <p className="max-w-prose text-sm text-muted">
                  That is somebody who has paid this way before, or whose name and email address are
                  both on record. Everything else waits for a person, and so does every refund.
                </p>
              </div>
              <ReceiptsBox checked={receipts} onChange={setReceipts} />
            </>
          )}
        </div>
      </Panel>
      <FormButtons
        submit={source === null ? 'Connect it' : 'Save'}
        form={form}
        cancel={source === null ? SERVICES_PATH : servicePath(source.id)}
      />
      {stepUp.dialog}
    </form>
  );
}

/** Connects an account, or changes what its payments become. */
export default function ServiceFormPage() {
  const paymentSourceId = useParam('paymentSourceId');
  const { state, retry } = useLoad(loadServiceForm, paymentSourceId);
  const canSet = useCan('fundraising.settings.manage');
  const title = paymentSourceId === '' ? 'Connect a payment service' : 'Change a payment service';
  return (
    <FundraisingScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Payment services', to: SERVICES_PATH },
          { label: title },
        ]}
      />
      {canSet ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) =>
            paymentSourceId !== '' && loaded.source === null ? (
              <EmptyState title="This connection is not here">
                It may belong to another organisation.
              </EmptyState>
            ) : !loaded.canKeepKeys && loaded.source === null ? (
              <Notice tone="warning" title="No service can be connected yet">
                {fundraisingRefusals.sourceNoKeys}
              </Notice>
            ) : (
              <ServiceForm key={paymentSourceId} loaded={loaded} />
            )
          }
        </WhenLoaded>
      ) : (
        <ReadOnly what="payment services" />
      )}
    </FundraisingScreen>
  );
}
