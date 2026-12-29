// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  FormDialog,
  Link,
  LinkButton,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useStepUp,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { StepUp } from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import {
  paymentPlatformLabels,
  paymentProblemLabels,
  paymentServiceKeys,
  paymentSourceStatusLabels,
} from '../contracts/index.ts';
import type { PaymentSource, PaymentSourceKey } from '../contracts/index.ts';
import {
  endService,
  loadService,
  loadServiceHistory,
  readServiceNow,
  setServiceKey,
} from './loaders.ts';
import { FundraisingScreen, linked, useParam } from './parts.tsx';
import {
  campaignPath,
  FUNDRAISING_PATH,
  PAYMENTS_PATH,
  servicePath,
  SERVICES_PATH,
  withQuery,
} from './paths.ts';
import { KeyFields } from './payments/KeyFields.tsx';
import { when } from './payments/when.ts';
import { count, formatDate } from './words.ts';

interface DialogProps {
  source: PaymentSource;
  stepUp: StepUp;
  onClose: () => void;
  onDone: (source: PaymentSource) => void;
}

function KeyDialog({ source, stepUp, onClose, onDone }: DialogProps) {
  const [key, setKey] = useState<PaymentSourceKey>({
    accountName:
      paymentServiceKeys[source.kind].accountName === null ? null : (source.accountName ?? ''),
    secret: '',
    practice: source.practice,
  });
  const form = useSubmit(['accountName', 'secret'], async () => {
    const saved = await stepUp.run(() => setServiceKey(source.id, key));
    if (saved !== null) onDone(saved);
  });
  return (
    <FormDialog
      title="Enter a new key"
      description="For the same account. What was read before stays as it is."
      submit="Save and try it"
      form={form}
      paused={stepUp.asking}
      onClose={onClose}
    >
      <KeyFields
        kind={source.kind}
        value={key}
        onChange={setKey}
        form={form}
        asksPractice={false}
      />
    </FormDialog>
  );
}

function EndDialog({ source, stepUp, onClose, onDone }: DialogProps) {
  const form = useSubmit([], async () => {
    const saved = await stepUp.run(() => endService(source.id));
    if (saved !== null) onDone(saved);
  });
  return (
    <FormDialog
      title={`Disconnect ${source.name}`}
      description="Its key is deleted here and no more payments are read. The payments and gifts you have stay. This cannot be undone, but you can connect the account again. Remember to delete the key in the service too."
      submit="Disconnect it"
      tone="danger"
      form={form}
      paused={stepUp.asking}
      onClose={onClose}
    />
  );
}

function Service({ loaded }: { loaded: PaymentSource }) {
  const [source, setSource] = useState(loaded);
  const [open, setOpen] = useState<'key' | 'end' | null>(null);
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const live = source.status !== 'ended';
  const canSet = useCan('fundraising.settings.manage') && live;
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadServiceHistory(source.id, query),
    [source.id],
  );
  useRecordTitle(source.name);
  // A key the service refused has to be changed before there is any use in asking again.
  const canAsk =
    !source.madeUp &&
    (source.status !== 'stopped' ||
      (source.problem !== 'key_refused' && source.problem !== 'no_secret'));
  const dialog = {
    source,
    stepUp,
    onClose: () => {
      setOpen(null);
    },
  };
  return (
    <>
      <PageHeader
        title={source.name}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Payment services', to: SERVICES_PATH },
          { label: source.name },
        ]}
        actions={
          canSet && (
            <>
              <Button
                variant="dangerOutline"
                onClick={() => {
                  setOpen('end');
                }}
              >
                Disconnect
              </Button>
              <Button
                onClick={() => {
                  setOpen('key');
                }}
              >
                New key
              </Button>
              <LinkButton to={`${servicePath(source.id)}/change`}>Change</LinkButton>
              {canAsk && (
                <Button
                  variant="primary"
                  onClick={() =>
                    void action.run(
                      () => readServiceNow(source.id),
                      (now) => {
                        setSource(now);
                        return 'Asking now. Payments show under Payments in a minute or two.';
                      },
                    )
                  }
                >
                  Read it now
                </Button>
              )}
            </>
          )
        }
      />
      {action.said}
      {source.problem !== null && (
        <Notice tone="danger" title="No payments are coming in from it">
          {paymentProblemLabels[source.problem]}
        </Notice>
      )}
      {source.madeUp && (
        <Notice tone="info" title="This connection is an example">
          It shows what a connection looks like. There is no account behind it, so nothing is read
          from it.
        </Notice>
      )}
      {source.practice && (
        <Notice tone="info" title="These are practice payments">
          They come from the service’s test account, so no money has moved. Mark them as not gifts
          rather than recording them.
        </Notice>
      )}
      <Stats
        label="This connection"
        items={[
          { label: 'Where it stands', value: paymentSourceStatusLabels[source.status] },
          { label: 'Last read', value: when(source.checkedAt) },
          {
            label: 'Payments to check',
            value: String(source.waiting),
            detail:
              source.waiting > 0 ? (
                <Link to={withQuery(PAYMENTS_PATH, { source: source.id })}>
                  Check {count(source.waiting, 'payment')}
                </Link>
              ) : undefined,
          },
        ]}
      />
      <Panel title="The connection">
        <SummaryList
          items={[
            { term: 'Service', value: paymentPlatformLabels[source.kind] },
            ...(source.accountName === null
              ? []
              : [
                  {
                    term: paymentServiceKeys[source.kind].accountName ?? 'Account',
                    value: source.accountName,
                  },
                ]),
            { term: 'Reads payments from', value: formatDate(source.startOn) },
            { term: 'Read up to', value: when(source.readTo) },
            { term: 'Gifts are paid by', value: source.method.label },
            { term: 'Campaign', value: linked(source.campaign, campaignPath, 'None') },
            ...(source.fund === null ? [] : [{ term: 'Fund', value: source.fund.name }]),
            {
              term: 'Payments from donors we know',
              value: source.recordsKnown ? 'Recorded by themselves' : 'Wait to be checked',
            },
            {
              term: 'Receipts',
              value: !source.receipts
                ? 'Not sent'
                : source.practice
                  ? 'Switched on, though none go out for practice payments'
                  : 'Emailed to donors',
            },
          ]}
        />
      </Panel>
      <RecordHistory load={loadHistory} what="this connection" />
      {open === 'key' && (
        <KeyDialog
          {...dialog}
          onDone={(saved) => {
            setOpen(null);
            setSource(saved);
            action.say('New key saved. Trying it now.');
          }}
        />
      )}
      {open === 'end' && (
        <EndDialog
          {...dialog}
          onDone={(saved) => {
            setOpen(null);
            setSource(saved);
            action.say('Disconnected.');
          }}
        />
      )}
      {stepUp.dialog}
    </>
  );
}

/** One connected account: whether it works, and what its payments become. */
export default function ServicePage() {
  const paymentSourceId = useParam('paymentSourceId');
  const { state, retry } = useLoad(loadService, paymentSourceId);
  return (
    <FundraisingScreen title="Payment service">
      <WhenLoaded state={state} label="Loading this connection" retry={retry}>
        {(source) => <Service key={source.id} loaded={source} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
