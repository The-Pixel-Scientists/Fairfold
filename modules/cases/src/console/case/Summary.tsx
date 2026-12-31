// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who the case is about, why it was opened and how it ended.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  DateInput,
  Link,
  LongText,
  Panel,
  PermittedLink,
  SummaryList,
  Tag,
  useSubmit,
  useTenantTimeZone,
  useWording,
} from '@pixel-scientists/ui';
import type { SummaryItem } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { transferCase, updateCase, updateCaseClient } from '../../contracts/index.ts';
import type { CaseClient, CaseOutcome } from '../../contracts/index.ts';
import { clientBody, ClientFields, clientFields, draftOf, useSeesCrm } from '../ClientFields.tsx';
import { lastField, naming } from '../forms.ts';
import { FormDialog, SelectBox } from '../Page.tsx';
import { casePath, crmPersonPath } from '../paths.ts';
import { referralBody, ReferralFields, referralFields } from '../ReferralFields.tsx';
import { ageOn, agreementWords, formatDay, labelOf, resultWords, stateWords } from '../words.ts';
import type { PartProps } from './CasePage.tsx';

function ClientDialog({
  client,
  record,
  onChanged,
  onClose,
}: PartProps & { client: CaseClient; onClose: () => void }) {
  const seesCrm = useSeesCrm();
  const [draft, setDraft] = useState(() => draftOf(client));
  const opened = useOpened(client);
  const form = useSubmit(
    clientFields,
    naming(lastField, async () => {
      onChanged(
        await opened((options) =>
          call(
            updateCaseClient,
            {
              params: { caseId: record.id },
              body: clientBody(draft, seesCrm),
            },
            options,
          ),
        ),
      );
      onClose();
    }),
  );
  return (
    <FormDialog
      title="Change their details"
      {...(client.otherCases.length === 0
        ? {}
        : { description: 'The same details show on their other cases.' })}
      submit="Save details"
      form={form}
      onClose={onClose}
    >
      <ClientFields draft={draft} onChange={setDraft} errorFor={form.errorFor} />
    </FormDialog>
  );
}

function ReferralDialog({
  record,
  choices,
  onChanged,
  onClose,
}: PartProps & { onClose: () => void }) {
  const seesCrm = useSeesCrm();
  const [first] = useState(() => ({
    priority: record.priority,
    source: record.source,
    reason: record.reason,
    referrer: record.referrer,
    referrerContact: record.referrerContact,
    organisation:
      record.referrerOrganisation === null
        ? null
        : {
            id: record.referrerOrganisation.id,
            label: record.referrerOrganisation.name ?? 'An organisation in CRM',
          },
  }));
  const [draft, setDraft] = useState<Parameters<typeof referralBody>[0]>(first);
  const [reviewOn, setReviewOn] = useState(record.reviewOn);
  const opened = useOpened(record);
  const form = useSubmit(
    [...referralFields, 'reviewOn'],
    naming(lastField, async () => {
      onChanged(
        await opened((options) =>
          call(
            updateCase,
            {
              params: { caseId: record.id },
              body: { ...referralBody(draft, seesCrm), reviewOn },
            },
            options,
          ),
        ),
      );
      onClose();
    }),
  );
  return (
    <FormDialog
      title="Change the referral"
      description="The date of the referral stays as it is, because the wait is counted from it."
      submit="Save referral"
      form={form}
      onClose={onClose}
    >
      <ReferralFields
        draft={draft}
        first={first}
        lists={choices.lists}
        onChange={setDraft}
        errorFor={form.errorFor}
      />
      <DateInput
        id="reviewOn"
        legend="Next review (optional)"
        hint="The case shows as late after this day until you set another."
        value={reviewOn}
        error={form.errorFor('reviewOn')}
        onChange={setReviewOn}
      />
    </FormDialog>
  );
}

function ServiceDialog({
  record,
  choices,
  onChanged,
  onClose,
}: PartProps & { onClose: () => void }) {
  const [serviceId, setServiceId] = useState('');
  const form = useSubmit(
    ['serviceId'],
    naming(lastField, async () => {
      onChanged(await call(transferCase, { params: { caseId: record.id }, body: { serviceId } }));
      onClose();
    }),
  );
  return (
    <FormDialog
      title="Move to another service"
      description="The people who take in new cases there are put on it. Whoever is on it now stays until you take them off."
      submit="Move the case"
      form={form}
      onClose={onClose}
    >
      <SelectBox
        id="serviceId"
        label="Service"
        value={serviceId}
        none="Choose one"
        options={choices.options.services
          .filter(({ id }) => id !== record.service.id)
          .map(({ id, name }) => ({ value: id, label: name ?? 'A service' }))}
        error={form.errorFor('serviceId')}
        onChange={setServiceId}
      />
    </FormDialog>
  );
}

/** Rows that have something in them. */
const filled = (rows: readonly (readonly [string, ReactNode])[]): SummaryItem[] =>
  rows
    .filter(([, value]) => value !== '' && value !== null)
    .map(([term, value]) => ({ term, value }));

function ClientPanel({ client, ...part }: PartProps & { client: CaseClient }) {
  const wording = useWording();
  const today = todayIn(useTenantTimeZone());
  const [changing, setChanging] = useState(false);
  return (
    <Panel
      title={wording('case.client')}
      actions={
        part.record.can.work && (
          <Button
            onClick={() => {
              setChanging(true);
            }}
          >
            Change <span className="sr-only">their details</span>
          </Button>
        )
      }
    >
      <SummaryList
        items={filled([
          ['Name', `${client.givenName} ${client.familyName}`.trim()],
          ['Likes to be called', client.knownAs],
          ['Pronouns', client.pronouns],
          [
            'Date of birth',
            client.bornOn === null
              ? ''
              : `${formatDay(client.bornOn)}, aged ${String(ageOn(client.bornOn, today))}`,
          ],
          ['Phone', client.phone],
          ['Email', client.email],
          [
            'Appointment reminders',
            agreementWords(client.emailReminders, part.record.reminderDays),
          ],
          [
            'Address',
            client.address && <span className="whitespace-pre-line">{client.address}</span>,
          ],
          ['Language', client.language],
          [
            'In an emergency',
            client.emergencyContact && (
              <span className="whitespace-pre-line wrap-anywhere">{client.emergencyContact}</span>
            ),
          ],
          [
            'In CRM',
            client.person && (
              <PermittedLink permission="crm.records.read" to={crmPersonPath(client.person.id)}>
                {client.person.name ?? 'Their record'}
              </PermittedLink>
            ),
          ],
          [
            'Other cases',
            client.otherCases.length > 0 && (
              <ul role="list" className="flex flex-col gap-1">
                {client.otherCases.map((other) => (
                  <li key={other.id}>
                    <Link to={casePath(other.id)}>{other.reference}</Link>{' '}
                    {`${other.service}, ${stateWords[other.state].label.toLowerCase()}`}
                  </li>
                ))}
              </ul>
            ),
          ],
        ]).filter(({ value }) => value !== false)}
      />
      {changing && (
        <ClientDialog
          {...part}
          client={client}
          onClose={() => {
            setChanging(false);
          }}
        />
      )}
    </Panel>
  );
}

function Ending({ record, choices }: PartProps) {
  if (record.endReason === null) return null;
  const declined = record.state === 'declined';
  return (
    <Panel title={declined ? 'Why it was turned down' : 'How it ended'}>
      <div className="flex flex-col gap-4">
        <SummaryList
          items={filled([
            [
              'Reason',
              labelOf(choices.lists, declined ? 'declineReasons' : 'endReasons', record.endReason),
            ],
            ['Date', record.closedOn === null ? '' : formatDay(record.closedOn)],
            [
              'Summary',
              record.endSummary && (
                <LongText lines={8} label="the summary">
                  {record.endSummary}
                </LongText>
              ),
            ],
          ])}
        />
        <Reached outcomes={record.outcomes} />
      </div>
    </Panel>
  );
}

function Reached({ outcomes }: { outcomes: readonly CaseOutcome[] }) {
  if (outcomes.length === 0) return null;
  return (
    <ul role="list" className="flex flex-col divide-y divide-divider">
      {outcomes.map((outcome) => (
        <li key={outcome.outcomeId} className="flex flex-col gap-1 py-2">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-ink">{outcome.name}</span>
            <Tag tone={resultWords[outcome.result].tone}>{resultWords[outcome.result].label}</Tag>
          </span>
          {outcome.note !== '' && (
            <span className="whitespace-pre-line wrap-anywhere text-muted">{outcome.note}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** How it ended each time before it was opened again. */
function EndedBefore({ record, choices }: PartProps) {
  if (record.earlierClosings.length === 0) return null;
  return (
    <Panel title="How it ended before">
      <ul role="list" className="flex flex-col divide-y divide-divider">
        {record.earlierClosings.map((closing) => (
          <li key={closing.id} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
            <SummaryList
              items={filled([
                [
                  'Reason',
                  closing.reason === null
                    ? ''
                    : labelOf(choices.lists, 'endReasons', closing.reason),
                ],
                ['Date', formatDay(closing.closedOn)],
                [
                  'Summary',
                  closing.summary && (
                    <LongText lines={8} label="the summary">
                      {closing.summary}
                    </LongText>
                  ),
                ],
              ])}
            />
            <Reached outcomes={closing.outcomes} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function Summary(part: PartProps) {
  const { record, choices } = part;
  const [asked, setAsked] = useState<'referral' | 'service' | null>(null);
  const live = record.state !== 'closed' && record.state !== 'declined';
  const elsewhere = choices.options.services.some(({ id }) => id !== record.service.id);
  const done = () => {
    setAsked(null);
  };
  const referral = filled([
    [
      'Why',
      record.reason && (
        <LongText lines={8} label="why they were referred">
          {record.reason}
        </LongText>
      ),
    ],
    ['Came from', labelOf(choices.lists, 'sources', record.source)],
    ['Referred by', record.referrer],
    ['Reach them on', record.referrerContact],
    ['Partner', record.referrerOrganisation?.name ?? ''],
    ['Priority', labelOf(choices.lists, 'priorities', record.priority)],
    ['Next review', record.reviewOn === null ? '' : formatDay(record.reviewOn)],
    ['Sent through', record.fromForm ? 'A form on your website' : ''],
  ]);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {record.client !== null && <ClientPanel {...part} client={record.client} />}
      <div className="flex flex-col gap-4">
        <Ending {...part} />
        <EndedBefore {...part} />
        <Panel
          title="The referral"
          actions={
            <>
              {record.can.allocate && live && elsewhere && (
                <Button
                  onClick={() => {
                    setAsked('service');
                  }}
                >
                  Move to another service
                </Button>
              )}
              {record.can.work && live && (
                <Button
                  onClick={() => {
                    setAsked('referral');
                  }}
                >
                  Change <span className="sr-only">the referral</span>
                </Button>
              )}
            </>
          }
        >
          <SummaryList items={referral} />
        </Panel>
      </div>
      {asked === 'referral' && <ReferralDialog {...part} onClose={done} />}
      {asked === 'service' && <ServiceDialog {...part} onClose={done} />}
    </div>
  );
}
