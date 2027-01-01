// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a person's page: what they agreed to hear about, what they asked the
// funder to stop, and a way to record that they rang or wrote to say stop
// (ADR 0033). There is no way to take a stop back, since only the person can.

import { call } from '@pixel-scientists/domain/api';
import {
  consentChannelLabels,
  consentChannels,
  getContactStops,
  recordContactStop,
  type ContactStops as Stops,
} from '@pixel-scientists/party/contracts';
import {
  Button,
  CheckboxGroup,
  Dialog,
  ErrorSummary,
  FormField,
  Panel,
  Select,
  SummaryList,
  formText,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useRef, useState } from 'react';

import { formatMoment } from './words.ts';

const load = (personId: string) => call(getContactStops, { params: { personId } });

const askedWords = {
  staff_entry: 'They told us, by phone, letter, email or in person',
  fps_request: 'A Fundraising Preference Service request',
} as const;

const reasonWords: Record<Stops['stops'][number]['reason'], string> = {
  staff_entry: 'They told us',
  fps_request: 'Fundraising Preference Service request',
  unsubscribed: 'They unsubscribed from an email',
  complained: 'They reported an email as spam',
};

function StopForm({
  personId,
  purposes,
  onSaved,
  onCancel,
}: {
  personId: string;
  purposes: Stops['purposes'];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [channels, setChannels] = useState<readonly string[]>(consentChannels);
  const [reason, setReason] = useState('staff_entry');
  const key = useRef(crypto.randomUUID());
  const form = useSubmit(['reason', 'purpose', 'channels'], async (data) => {
    const purpose = formText(data, 'purpose');
    await call(
      recordContactStop,
      {
        params: { personId },
        body: {
          reason,
          purpose: purpose === '' ? null : purpose,
          channels: consentChannels.filter((channel) => channels.includes(channel)),
        },
      },
      { idempotencyKey: key.current },
    );
    onSaved();
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField id="reason" label="How they asked" error={form.errorFor('reason')}>
        <Select
          name="reason"
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        >
          {Object.entries(askedWords).map(([value, words]) => (
            <option key={value} value={value}>
              {words}
            </option>
          ))}
        </Select>
      </FormField>
      {reason === 'staff_entry' && (
        <FormField id="purpose" label="What to stop" error={form.errorFor('purpose')}>
          <Select name="purpose" defaultValue="">
            <option value="">All marketing</option>
            {purposes.map(({ key: value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <CheckboxGroup
        legend="Stop contacting them by"
        id="channels"
        name="channels"
        values={channels}
        onValuesChange={setChannels}
        options={consentChannels.map((value) => ({ value, label: consentChannelLabels[value] }))}
        error={form.errorFor('channels')}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Stop marketing to them
        </Button>
      </div>
    </form>
  );
}

function Shown({ stops }: { stops: Stops }) {
  return (
    <div className="flex flex-col gap-4">
      {stops.choices.length === 0 && (
        <p className="text-muted">
          This person has not agreed to hear about anything, so no marketing goes to them.
        </p>
      )}
      {stops.choices.length > 0 && (
        <SummaryList
          items={stops.choices.map((choice) => ({
            term: `${choice.purposeLabel}, by ${consentChannelLabels[choice.channel].toLowerCase()}`,
            value: choice.allowed ? 'Allowed' : 'Not allowed',
          }))}
        />
      )}
      {stops.stops.length > 0 && (
        <section aria-label="What they asked you to stop" className="flex flex-col gap-2">
          <h3 className="text-body font-semibold text-ink">What they asked you to stop</h3>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-ink">
            {stops.stops.map((stop) => (
              <li key={stop.id}>
                {stop.purposeLabel ?? 'All marketing'}, by{' '}
                {consentChannelLabels[stop.channel].toLowerCase()}, on{' '}
                {formatMoment(stop.recordedAt)}. {reasonWords[stop.reason]}.
              </li>
            ))}
          </ul>
          <p className="text-body text-muted">
            Only they can start it again, by agreeing from their own account.
          </p>
        </section>
      )}
    </div>
  );
}

function StopsPanel({ personId, active, onStopped }: Props) {
  const { state, retry } = useLoad(load, personId);
  const may = useCan('party.records.manage') && active;
  const [asking, setAsking] = useState(false);
  const close = () => {
    setAsking(false);
  };
  return (
    <Panel
      title="Marketing"
      actions={
        may && state.status === 'ready' ? (
          <Button
            onClick={() => {
              setAsking(true);
            }}
          >
            Record that they asked you to stop
          </Button>
        ) : undefined
      }
    >
      <WhenLoaded state={state} label="Loading what they want to hear about" retry={retry}>
        {(stops) => (
          <>
            <Shown stops={stops} />
            <Dialog
              open={asking}
              onOpenChange={(open) => {
                if (!open) close();
              }}
              title="Record that they asked you to stop"
              description="No marketing you send from here goes to them after this. Emails they need, such as a decision or a receipt, still do. You can't undo this: only they can agree again, from their own account."
            >
              <StopForm
                personId={personId}
                purposes={stops.purposes}
                onSaved={() => {
                  close();
                  onStopped('Recorded. Marketing to them has stopped.');
                  retry();
                }}
                onCancel={close}
              />
            </Dialog>
          </>
        )}
      </WhenLoaded>
    </Panel>
  );
}

interface Props {
  personId: string;
  /** Whether the record can still be changed. */
  active: boolean;
  onStopped: (words: string) => void;
}

/** Shown to a member who may read people's records; recording a stop needs the right to change them. */
export function ContactStops(props: Props) {
  return useCan('party.records.read') ? <StopsPanel {...props} /> : null;
}
