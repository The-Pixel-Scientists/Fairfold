// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Takes a referral in: from a phone call or a letter, or from a response to
// a public form, whose answers fill the boxes for a person to check.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  DateInput,
  EmptyState,
  ErrorSummary,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSearch,
  useSubmit,
  useTenantTimeZone,
  useCan,
  useWording,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import {
  createCase,
  listCaseClients,
  listWaitingResponses,
  takeInQuerySchema,
} from '../contracts/index.ts';
import type { WaitingResponse } from '../contracts/index.ts';
import {
  clientBody,
  ClientFields,
  clientFields,
  emptyClient,
  useSeesCrm,
} from './ClientFields.tsx';
import { Finder } from './Finder.tsx';
import type { Found } from './Finder.tsx';
import { lastField, naming, refuse } from './forms.ts';
import { loadChoices } from './loaders.ts';
import type { Choices } from './loaders.ts';
import { Gate, LinkButton, SelectBox } from './Page.tsx';
import { casePath, CASES_PATH, REFERRALS_PATH, SERVICES_PATH } from './paths.ts';
import { referralBody, ReferralFields, referralFields } from './ReferralFields.tsx';
import type { ReferralDraft } from './ReferralFields.tsx';
import { formatDay } from './words.ts';

const FIELDS = ['serviceId', 'clientId', ...clientFields, 'referredOn', ...referralFields];

async function findClients(term: string): Promise<readonly Found[]> {
  const { clients } = await call(listCaseClients, { query: { q: term } });
  return clients.map(({ id, name, bornOn, reference }) => ({
    id,
    label: `${name}${bornOn === null ? '' : `, born ${formatDay(bornOn)}`} (${reference})`,
  }));
}

async function loadPage(responseId: string | undefined) {
  const [choices, waiting] = await Promise.all([
    loadChoices(),
    responseId === undefined ? null : call(listWaitingResponses, {}),
  ]);
  return {
    choices,
    response: waiting?.responses.find(({ id }) => id === responseId) ?? null,
  };
}

function ReferralForm({
  choices,
  response,
}: {
  choices: Choices;
  response: WaitingResponse | null;
}) {
  const navigate = useNavigate();
  const wording = useWording();
  const client = wording('case.client').toLowerCase();
  const seesCrm = useSeesCrm();
  const settings = useCan('cases.settings.manage');
  const today = todayIn(useTenantTimeZone());
  const { lists, options } = choices;
  const boxes = response?.boxes;
  const [start] = useState(() => ({
    client: {
      ...emptyClient,
      givenName: boxes?.givenName ?? '',
      familyName: boxes?.familyName ?? '',
      email: boxes?.email ?? '',
      phone: boxes?.phone ?? '',
    },
    referral: {
      priority: '',
      source:
        boxes !== undefined && lists.sources.some(({ code, inUse }) => code === 'website' && inUse)
          ? 'website'
          : '',
      reason: boxes?.reason ?? '',
      referrer: boxes?.referrer ?? '',
      referrerContact: '',
      organisation: null,
    },
  }));
  const [who, setWho] = useState('new');
  const [known, setKnown] = useState<Found | null>(null);
  const [person, setPerson] = useState(start.client);
  const [referral, setReferral] = useState<ReferralDraft>(start.referral);
  const [serviceId, setServiceId] = useState(
    response?.service.id ?? (options.services.length === 1 ? options.services[0]?.id : '') ?? '',
  );
  const [referredOn, setReferredOn] = useState<string | null>(today);
  const [madeId, setMadeId] = useState<string | null>(null);
  useLeaveGuard(madeId === null && (person !== start.client || referral !== start.referral));

  const form = useSubmit(
    FIELDS,
    naming(lastField, async () => {
      if (who === 'known' && known === null) {
        refuse([{ field: 'body.clientId', message: `Search for the ${client} and choose them.` }]);
      }
      const made = await call(createCase, {
        body: {
          clientId: who === 'known' ? (known?.id ?? null) : null,
          client: who === 'known' ? null : clientBody(person, seesCrm),
          serviceId,
          referredOn: referredOn ?? '',
          ...referralBody(referral, seesCrm),
          formResponseId: response?.id ?? null,
        },
      });
      setMadeId(made.id);
    }),
  );
  // Goes on only once the guard above has gone with the render that saved it.
  useEffect(() => {
    if (madeId !== null) navigate(casePath(madeId));
  }, [madeId, navigate]);

  if (options.services.length === 0) {
    return (
      <EmptyState
        title="There is no service to refer to yet"
        action={
          settings ? (
            <LinkButton to={SERVICES_PATH} variant="primary">
              Add a service
            </LinkButton>
          ) : (
            <LinkButton to={CASES_PATH}>Back to Case Management</LinkButton>
          )
        }
      >
        <p>
          {settings
            ? 'A referral needs a service to go to. Add the first one in the settings.'
            : 'Ask an administrator to add one in the Case Management settings.'}
        </p>
      </EmptyState>
    );
  }
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {response !== null && (
        <Notice tone="info" title="Filled in from a form">
          <p>
            These answers came from the public. Check them, and change anything that is in the wrong
            box. The response itself stays as it was sent.
          </p>
        </Notice>
      )}
      <Panel title="Who it is about">
        <div className="flex flex-col gap-4">
          <RadioGroup
            legend="Have you helped them before?"
            name="who"
            value={who}
            onValueChange={setWho}
            options={[
              { value: 'new', label: 'No, or I am not sure' },
              {
                value: 'known',
                label: 'Yes, they have another case I can open',
                hint: 'Their details are shared between their cases, so they are not typed twice.',
              },
            ]}
          />
          {who === 'known' ? (
            <Finder
              id="clientId"
              label={wording('case.client')}
              hint="Search by name or by the reference of another case."
              find={findClients}
              chosen={known}
              onChange={setKnown}
              error={form.errorFor('clientId')}
            />
          ) : (
            <ClientFields draft={person} onChange={setPerson} errorFor={form.errorFor} />
          )}
        </div>
      </Panel>
      <Panel title="The referral">
        <div className="flex flex-col gap-4">
          <SelectBox
            id="serviceId"
            label="Service"
            value={serviceId}
            {...(serviceId === '' ? { none: 'Choose one' } : {})}
            options={options.services.map(({ id, name }) => ({
              value: id,
              label: name ?? 'A service',
            }))}
            error={form.errorFor('serviceId')}
            onChange={setServiceId}
          />
          <DateInput
            id="referredOn"
            legend="Date of the referral"
            hint="The wait is counted from this day, and it cannot be changed later."
            value={referredOn}
            error={form.errorFor('referredOn')}
            onChange={setReferredOn}
          />
          <ReferralFields
            draft={referral}
            first={start.referral}
            lists={lists}
            onChange={setReferral}
            errorFor={form.errorFor}
          />
        </div>
      </Panel>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Add the referral
        </Button>
        <LinkButton to={response === null ? CASES_PATH : REFERRALS_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function NewCase() {
  const search = useSearch(takeInQuerySchema);
  const responseId = search.success ? search.data.response : undefined;
  const { state, retry } = useLoad(loadPage, responseId);
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Case Management', to: CASES_PATH }, { label: 'New referral' }]}
        title="New referral"
        description="Adding it does not promise them anything. Someone decides next whether to take it on."
      />
      <WhenLoaded state={state} label="Loading the form" retry={retry}>
        {({ choices, response }) =>
          responseId !== undefined && response === null ? (
            <EmptyState
              title="This referral is no longer waiting"
              action={<LinkButton to={REFERRALS_PATH}>See what is waiting</LinkButton>}
            >
              <p>Someone else has added it, or the response has been removed.</p>
            </EmptyState>
          ) : (
            <ReferralForm key={responseId ?? 'new'} choices={choices} response={response} />
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function NewCasePage() {
  return (
    <Gate permission="cases.cases.write" title="New referral">
      <NewCase />
    </Gate>
  );
}
