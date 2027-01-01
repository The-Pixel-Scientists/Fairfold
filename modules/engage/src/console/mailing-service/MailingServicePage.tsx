// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the funder's own mailing service (ADR 0131), on one page:
// linking an account, choosing the audience there and what people must have
// agreed to, which lists and segments go, and where everybody sent stands.

import { ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber, messages } from '@pixel-scientists/domain/platform';
import {
  Button,
  ConfirmButton,
  DataTable,
  EmptyState,
  ErrorSummary,
  FormDialog,
  FormField,
  Input,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  Select,
  Stats,
  SummaryList,
  Tag,
  useAction,
  useCan,
  useLoad,
  useStepUp,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column, StepUp } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useEffect, useState } from 'react';

import { engageMessages, mailingServiceKeys, mailingServices } from '../../contracts/index.ts';
import type {
  Audience,
  AudienceOptions,
  MailingServiceKey,
  ServiceEstimate,
  ServiceLink,
  ServiceOverview,
  ServiceShare,
} from '../../contracts/index.ts';
import {
  addServiceShare,
  chooseServiceAudience,
  endService,
  endServiceShare,
  estimateService,
  linkService,
  loadMailingService,
  setServiceKey,
  updateService,
} from '../loaders.ts';
import { EngageSections, Gate, None } from '../Page.tsx';
import { ENGAGE_PATH } from '../paths.ts';
import { naming, topField } from '../problems.ts';
import { formatMoment, people, purposeLabel } from '../words.ts';
import { People } from './People.tsx';
import {
  linkStatusWords,
  owedWords,
  problemWords,
  serviceName,
  shareName,
  shareProblemWords,
} from './words.ts';

const TITLE = 'Mailing service';

const EVERY_MS = 3000;
/** A minute and a half. After that the page is read again by hand. */
const MOST_TIMES = 30;

/** While something is on its way, reads it again every few seconds until it settles. */
function useWatch(waiting: boolean, read: () => Promise<unknown>): void {
  useEffect(() => {
    if (!waiting) return;
    let times = 0;
    const timer = setInterval(() => {
      times += 1;
      if (times >= MOST_TIMES) clearInterval(timer);
      // A read that fails is tried again on the next turn.
      read().catch(() => undefined);
    }, EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [waiting, read]);
}

interface Parts {
  readonly stepUp: StepUp;
  readonly action: Action;
  readonly onChanged: (overview: ServiceOverview) => void;
}

/** What goes to the service, and what never does, said before anything can. */
function WhatGoes() {
  return (
    <ul className="flex max-w-2xl list-disc flex-col gap-1.5 pl-5 text-body text-ink">
      <li>
        Only people who have agreed to hear about one thing you choose are sent. Fairfold checks
        each person as they go.
      </li>
      <li>
        Their email address, first name, last name and a tag for each list are sent. Nothing else
        is.
      </li>
      <li>An unsubscribe there ends their consent here, and an unsubscribe here ends it there.</li>
      <li>Erasing somebody here deletes them there for good.</li>
      <li>
        Taking somebody off a list only takes its tag off there. They stay subscribed, because they
        have not asked to leave.
      </li>
    </ul>
  );
}

function KeyField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <FormField
      id="apiKey"
      label="API key"
      hint="In Mailchimp, under your profile, Extras, then API keys. It is kept encrypted here and never shown again."
      error={error}
    >
      <Input
        type="password"
        value={value}
        autoComplete="off"
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

function StartForm({
  cannotLink,
  stepUp,
  onChanged,
}: Parts & { cannotLink: ServiceOverview['cannotLink'] }) {
  const [service, setService] = useState<MailingServiceKey>(
    cannotLink === null ? 'mailchimp' : 'practice',
  );
  const [apiKey, setApiKey] = useState('');
  const { takesKey, keptIn, label } = mailingServices[service];
  const form = useSubmit(
    ['service', 'apiKey'],
    naming(topField, async () => {
      const next = await stepUp.run(() =>
        linkService(service === 'mailchimp' ? { service, apiKey } : { service }),
      );
      if (next !== null) onChanged(next);
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <RadioGroup
        id="service"
        legend="Service"
        name="service"
        value={service}
        error={form.errorFor('service')}
        onValueChange={(value) => {
          setService(value as MailingServiceKey);
        }}
        options={mailingServiceKeys.map((value) => ({
          value,
          label: mailingServices[value].label,
          hint:
            value === 'practice'
              ? 'Made up. It sends nothing anywhere, so you can see how the link works.'
              : 'Your own account, with an API key you make there.',
        }))}
      />
      {keptIn !== null && (
        <Notice tone="warning" title={`${label} keeps people's details in ${keptIn}`}>
          Sending them there is a transfer outside the UK. Agree it with whoever looks after data
          protection for you, and say so in your privacy notice, before you link it.
        </Notice>
      )}
      {takesKey && cannotLink === null && (
        <KeyField value={apiKey} error={form.errorFor('apiKey')} onChange={setApiKey} />
      )}
      {takesKey && cannotLink !== null && (
        <Notice tone="warning" title={`${label} can't be linked here`}>
          {cannotLink === 'demo'
            ? 'Anyone can sign in to this demo, so it takes no key to a real account. Try the practice service.'
            : 'Ask whoever runs this server to set the connection, unsubscribe and suppression secrets.'}
        </Notice>
      )}
      <div>
        <Button
          type="submit"
          variant="primary"
          disabled={takesKey && cannotLink !== null}
          aria-disabled={form.pending || undefined}
        >
          Link {serviceName(service)}
        </Button>
      </div>
    </form>
  );
}

function AudienceForm({
  overview,
  options,
  link,
  stepUp,
  onChanged,
}: Parts & { overview: ServiceOverview; options: AudienceOptions; link: ServiceLink }) {
  const [audienceId, setAudienceId] = useState('');
  const [purpose, setPurpose] = useState('');
  const form = useSubmit(
    ['audienceId', 'purpose'],
    naming(topField, async () => {
      const next = await stepUp.run(() => chooseServiceAudience({ audienceId, purpose }));
      if (next !== null) onChanged(next);
    }),
  );
  const service = serviceName(link.service);
  if (overview.audiences.length === 0) {
    return (
      <EmptyState title={`There is no audience in ${link.accountName ?? 'the account'} yet`}>
        <p>Make one in {service}, then choose “Update now”.</p>
      </EmptyState>
    );
  }
  return (
    <Panel title="Where people go, and what they agreed to">
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <FormField
          id="audienceId"
          label={`Audience in ${service}`}
          hint="Everyone you send goes to this one, and unsubscribes are read from this one only. You can't change it later without ending the link."
          error={form.errorFor('audienceId')}
        >
          <Select
            value={audienceId}
            onChange={(event) => {
              setAudienceId(event.currentTarget.value);
            }}
          >
            <option value="">Choose an audience</option>
            {overview.audiences.map(({ id, name, people: there }) => (
              <option key={id} value={id}>
                {name} ({people(there)})
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          id="purpose"
          label="What people must have agreed to hear about"
          hint="Nobody who has not agreed to this is ever sent."
          error={form.errorFor('purpose')}
        >
          <Select
            value={purpose}
            onChange={(event) => {
              setPurpose(event.currentTarget.value);
            }}
          >
            <option value="">Choose a purpose</option>
            {options.purposes.map(({ key, label }) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save and carry on
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** One choice in a list: `everyone`, `list:<id>` or `segment:<id>`; empty for none yet. */
function audienceOf(choice: string): Audience | null {
  if (choice === 'everyone') return { kind: 'everyone' };
  const [kind, id] = choice.split(':');
  return (kind === 'list' || kind === 'segment') && id !== undefined ? { kind, id } : null;
}

function EstimateWords({ estimate }: { estimate: ServiceEstimate }) {
  const left = [
    ...(estimate.notAgreed > 0 ? [`${people(estimate.notAgreed)} who have not agreed`] : []),
    ...(estimate.noAddress > 0 ? [`${people(estimate.noAddress)} with no email address`] : []),
  ];
  return (
    <>
      <strong>{people(estimate.allowed)}</strong> would go
      {left.length > 0 && <>, leaving out {left.join(' and ')}</>}.
    </>
  );
}

function ShareDialog({
  link,
  options,
  stepUp,
  onClose,
  onAdded,
}: {
  link: ServiceLink;
  options: AudienceOptions;
  stepUp: StepUp;
  onClose: () => void;
  onAdded: (overview: ServiceOverview) => void;
}) {
  const [choice, setChoice] = useState('');
  const [tag, setTag] = useState('');
  const [estimate, setEstimate] = useState<{ for: string; words: ServiceEstimate | null }>({
    for: '',
    words: null,
  });
  const form = useSubmit(
    ['audience', 'tag'],
    naming(topField, async () => {
      const audience = audienceOf(choice);
      if (audience === null) {
        throw new ProblemError(400, messages.fixFields, {
          errors: [{ field: 'audience', message: engageMessages.audience }],
        });
      }
      const next = await stepUp.run(() => addServiceShare({ audience, tag }));
      if (next !== null) onAdded(next);
    }),
  );
  const choose = (value: string) => {
    setChoice(value);
    const audience = audienceOf(value);
    const named = [...options.lists, ...options.segments].find(({ id }) =>
      value.endsWith(`:${id}`),
    );
    // The tag starts as the list's own name, until somebody writes another.
    if (tag === '' || [...options.lists, ...options.segments].some(({ name }) => name === tag)) {
      setTag((named?.name ?? '').slice(0, 100));
    }
    if (audience === null) return;
    estimateService(audience).then(
      (words) => {
        setEstimate({ for: value, words });
      },
      () => {
        setEstimate({ for: value, words: null });
      },
    );
  };
  const service = serviceName(link.service);
  return (
    <FormDialog
      title={`Send people to ${service}`}
      submit="Start sending"
      form={form}
      paused={stepUp.asking}
      onClose={onClose}
    >
      <FormField id="audience" label="Who to send" error={form.errorFor('audience')}>
        <Select
          value={choice}
          onChange={(event) => {
            choose(event.currentTarget.value);
          }}
        >
          <option value="">Choose who to send</option>
          <option value="everyone">Everyone who agreed</option>
          {options.lists.length > 0 && (
            <optgroup label="Lists">
              {options.lists.map(({ id, name }) => (
                <option key={id} value={`list:${id}`}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
          {options.segments.length > 0 && (
            <optgroup label="Segments">
              {options.segments.map(({ id, name }) => (
                <option key={id} value={`segment:${id}`}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
      </FormField>
      <p role="status" className="text-body text-ink empty:hidden">
        {estimate.for === choice && estimate.words !== null && (
          <EstimateWords estimate={estimate.words} />
        )}
      </p>
      <FormField
        id="tag"
        label={`Tag in ${service}`}
        hint="Use it there to choose who an email goes to. It is kept beside each person's address, so leave out anything private about them."
        error={form.errorFor('tag')}
      >
        <Input
          value={tag}
          maxLength={100}
          onChange={(event) => {
            setTag(event.currentTarget.value);
          }}
        />
      </FormField>
      <p className="text-body text-muted">
        They start to go as soon as you choose “Start sending”. After that, {service} is brought up
        to date every hour as the list changes.
      </p>
    </FormDialog>
  );
}

function Shares({
  overview,
  link,
  options,
  canAdd,
  canStop,
  stepUp,
  action,
  onChanged,
}: Parts & {
  overview: ServiceOverview;
  link: ServiceLink;
  options: AudienceOptions;
  canAdd: boolean;
  canStop: boolean;
}) {
  const { untagged } = overview.counts;
  const [adding, setAdding] = useState(false);
  const service = serviceName(link.service);
  const add = (
    <Button
      variant={overview.shares.length === 0 ? 'primary' : 'secondary'}
      onClick={() => {
        setAdding(true);
      }}
    >
      Send a list or segment
    </Button>
  );
  const columns: readonly Column<ServiceShare>[] = [
    {
      key: 'who',
      header: 'Who goes',
      rowHeader: true,
      cell: (share) => (
        <>
          {shareName(share)}
          {share.problem !== null && (
            <span className="block text-sm font-normal text-warning">
              {shareProblemWords[share.problem]}
            </span>
          )}
        </>
      ),
    },
    { key: 'tag', header: 'Tag there', cell: ({ tag }) => tag },
    {
      key: 'people',
      header: 'There now',
      align: 'end',
      cell: (share) => formatNumber(share.people),
    },
    ...(canStop
      ? [
          {
            key: 'stop',
            header: <span className="sr-only">Change</span>,
            align: 'end' as const,
            cell: (share: ServiceShare) => (
              <ConfirmButton
                label="Stop sending"
                about={shareName(share)}
                title={`Stop sending ${shareName(share)}?`}
                detail={`Nobody new goes, and the tag “${share.tag}” is taken off the people who have it. They stay subscribed in ${service}, because they have not asked to leave.`}
                submit="Stop sending"
                action={() => endServiceShare(share.id)}
                onDone={(next) => {
                  onChanged(next);
                  action.say(`${shareName(share)} is no longer sent.`);
                }}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel title="Who goes there" actions={canAdd && overview.shares.length > 0 ? add : undefined}>
      <DataTable
        caption="Lists and segments sent to the mailing service"
        captionHidden
        columns={columns}
        rows={overview.shares}
        rowKey={({ id }) => id}
        empty={
          <EmptyState
            title="Nobody is sent yet"
            headingLevel="h3"
            {...(canAdd ? { action: add } : {})}
          >
            <p>Choose a list or segment from your CRM, or everyone who agreed.</p>
          </EmptyState>
        }
      />
      {overview.counts.sent > 0 && (
        <p className="max-w-2xl text-body text-muted">
          In {service}, send each campaign to a tag.
          {untagged > 0
            ? ` One sent to the whole audience also reaches the ${people(untagged)} there with no tag, who are on none of these lists any more.`
            : ' One sent to the whole audience also reaches people who are on none of these lists any more.'}{' '}
          If somebody asks you to stop, unsubscribe them there: within the hour their consent here
          ends too.
        </p>
      )}
      {adding && (
        <ShareDialog
          link={link}
          options={options}
          stepUp={stepUp}
          onClose={() => {
            setAdding(false);
          }}
          onAdded={(next) => {
            setAdding(false);
            onChanged(next);
            action.say('People are on their way.');
          }}
        />
      )}
    </Panel>
  );
}

function KeyDialog({
  link,
  stepUp,
  onClose,
  onSaved,
}: {
  link: ServiceLink;
  stepUp: StepUp;
  onClose: () => void;
  onSaved: (overview: ServiceOverview) => void;
}) {
  const [apiKey, setApiKey] = useState('');
  const opened = useOpened({ updatedAt: link.keyChangedAt });
  const form = useSubmit(
    ['apiKey'],
    naming(topField, async () => {
      const next = await stepUp.run(() => opened((options) => setServiceKey({ apiKey }, options)));
      if (next !== null) onSaved(next);
    }),
  );
  return (
    <FormDialog
      title="Enter a new key"
      description="Use a key from the same account. The audience and everybody already sent stay as they are."
      submit="Save the key"
      form={form}
      paused={stepUp.asking}
      onClose={onClose}
    >
      <KeyField value={apiKey} error={form.errorFor('apiKey')} onChange={setApiKey} />
    </FormDialog>
  );
}

/** Ending a link that has stopped leaves behind what a working one would have dealt with. */
function stoppedEnd({ counts, owed }: ServiceOverview, service: string): string {
  const left = owedWords(owed, people);
  return [
    'The link has stopped, so Fairfold can no longer bring back who unsubscribed or unsubscribe anybody there.',
    left === '' ? '' : `Still in ${service}: ${left}.`,
    'If you can, put it right first. The key is deleted either way.',
    counts.sent === 0 ? '' : `${people(counts.sent)} it sent stay in ${service}.`,
  ]
    .filter((words) => words !== '')
    .join(' ');
}

function Connection({
  overview,
  link,
  options,
  canManage,
  canUpdate,
  stepUp,
  action,
  onChanged,
}: Parts & {
  overview: ServiceOverview;
  link: ServiceLink;
  options: AudienceOptions;
  canManage: boolean;
  canUpdate: boolean;
}) {
  const [keying, setKeying] = useState(false);
  const { takesKey } = mailingServices[link.service];
  const service = serviceName(link.service);
  const status = linkStatusWords[link.status];
  return (
    <Panel title="The link">
      <div className="flex flex-col gap-5">
        <SummaryList
          items={[
            { term: 'Service', value: mailingServices[link.service].label },
            { term: 'Account', value: link.accountName ?? <None words="Not read yet" /> },
            { term: 'How it stands', value: <Tag tone={status.tone}>{status.label}</Tag> },
            { term: 'Audience', value: link.audienceName ?? <None words="Not chosen yet" /> },
            {
              term: 'People agreed to hear about',
              value: purposeLabel(link.purpose, options) ?? <None words="Not chosen yet" />,
            },
            {
              term: 'Last up to date',
              value:
                link.syncedAt === null ? (
                  <None words="Not yet" />
                ) : (
                  `${formatMoment(link.syncedAt)}. It is brought up to date every hour.`
                ),
            },
          ]}
        />
        {(canManage || canUpdate) && (
          <div className="flex flex-wrap gap-3">
            {canUpdate && link.status !== 'new' && (
              <Button
                onClick={() => {
                  void action.run(updateService, (next) => {
                    onChanged(next);
                    return `Updating ${service}.`;
                  });
                }}
              >
                Update now
              </Button>
            )}
            {canManage && takesKey && (
              <Button
                onClick={() => {
                  setKeying(true);
                }}
              >
                Enter a new key
              </Button>
            )}
            {canManage && (
              <ConfirmButton
                label="End the link"
                title={`End the link to ${service}?`}
                detail={
                  link.status === 'stopped' && link.audienceId !== null
                    ? stoppedEnd(overview, service)
                    : overview.counts.sent === 0
                      ? 'The key is deleted.'
                      : `Fairfold brings back the last unsubscribes, then deletes the key. ${people(overview.counts.sent)} it sent stay in ${service}. After that, an unsubscribe or an erasure on one side no longer reaches the other, so you have to do it in both.`
                }
                submit="End the link"
                stepUp={stepUp}
                action={endService}
                onDone={onChanged}
              />
            )}
          </div>
        )}
      </div>
      {keying && (
        <KeyDialog
          link={link}
          stepUp={stepUp}
          onClose={() => {
            setKeying(false);
          }}
          onSaved={(next) => {
            setKeying(false);
            onChanged(next);
            action.say('Key saved.');
          }}
        />
      )}
    </Panel>
  );
}

/** What the last link left behind, for as long as there is no other. */
function Ended({ overview, link }: { overview: ServiceOverview; link: ServiceLink }) {
  const { sent } = overview.counts;
  const service = serviceName(link.service);
  const owed = owedWords(overview.owed, people);
  return (
    <Notice
      tone={link.problem === null && owed === '' ? 'neutral' : 'warning'}
      title={
        link.endedAt === null
          ? `The link to ${service} has ended`
          : `The link to ${service} ended on ${formatMoment(link.endedAt)}`
      }
    >
      {link.problem === null
        ? 'The last unsubscribes were brought back and the key was deleted.'
        : `The key was deleted, but the last unsubscribes could not be brought back, because ${service} did not answer or refused the key.`}
      {owed !== '' &&
        ` Still in ${service}: ${owed}. Link the same audience again and Fairfold does it first, or do it there by hand: the list below says who, as far as their record still does.`}
      {sent > 0 &&
        ` ${people(sent)} it sent are still in ${service}: when somebody unsubscribes or is erased here, do the same there.`}
    </Notice>
  );
}

function Loaded({
  loaded,
}: {
  loaded: { readonly overview: ServiceOverview; readonly options: AudienceOptions };
}) {
  const [overview, setOverview] = useState(loaded.overview);
  const canSend = useCan('engage.mailings.send');
  const canManage = useCan('engage.service.manage');
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const read = useCallback(async () => {
    setOverview((await loadMailingService()).overview);
  }, []);
  const { link, counts } = overview;
  const { options } = loaded;
  const busy =
    link !== null &&
    (link.status === 'new' ||
      link.status === 'ending' ||
      (link.status === 'working' &&
        (counts.toDo > 0 || (overview.shares.length > 0 && link.syncedAt === null))));
  useWatch(busy, read);
  const parts: Parts = { stepUp, action, onChanged: setOverview };

  if (link === null || link.status === 'ended') {
    return (
      <>
        {action.said}
        {link !== null && <Ended overview={overview} link={link} />}
        {link !== null && overview.owed.toDelete + overview.owed.toStop > 0 && (
          <People version={JSON.stringify([link.id, counts])} />
        )}
        <Panel title="Link the service you send newsletters from">
          <div className="flex flex-col gap-5">
            <WhatGoes />
            {canManage ? (
              <StartForm cannotLink={overview.cannotLink} {...parts} />
            ) : (
              <p className="text-body text-muted">
                Someone who may link a mailing service at your organisation can do it here.
              </p>
            )}
          </div>
        </Panel>
        {stepUp.dialog}
      </>
    );
  }
  const service = serviceName(link.service);
  const chosen = link.audienceId !== null;
  return (
    <>
      {action.said}
      {link.status === 'stopped' && link.problem !== null && (
        <Notice tone="danger" title={`The link to ${service} has stopped`}>
          {problemWords[link.problem](service)}
          {chosen &&
            ' Until then nobody new goes, and an unsubscribe on one side does not reach the other.'}
        </Notice>
      )}
      {link.status === 'new' && (
        <Notice tone="info" title={`Reading your account in ${service}`}>
          This takes a few seconds. The page carries on by itself.
        </Notice>
      )}
      {link.status === 'ending' && (
        <Notice tone="info" title={`Ending the link to ${service}`}>
          Fairfold is bringing back the last unsubscribes. Then it deletes the key.
        </Notice>
      )}
      {!chosen && link.status === 'working' && canManage && (
        <AudienceForm overview={overview} options={options} link={link} {...parts} />
      )}
      {chosen && (
        <>
          <Stats
            label="People sent to the mailing service"
            items={[
              {
                label: 'Subscribed there',
                value: formatNumber(counts.sent),
                ...(counts.toDo > 0 ? { detail: `${people(counts.toDo)} to update` } : {}),
              },
              { label: 'Unsubscribed there', value: formatNumber(counts.left) },
              {
                label: 'Unsubscribed by Fairfold',
                value: formatNumber(counts.stopped),
                detail: 'Their consent here ended',
              },
              {
                label: 'Could not go',
                value: formatNumber(counts.bounced + counts.away + counts.refused),
              },
            ]}
          />
          <Shares
            overview={overview}
            link={link}
            options={options}
            canAdd={canManage && link.status !== 'ending'}
            canStop={canSend && link.status !== 'ending'}
            {...parts}
          />
        </>
      )}
      <Connection
        overview={overview}
        link={link}
        options={options}
        canManage={canManage && link.status !== 'ending'}
        canUpdate={canSend && link.status !== 'ending'}
        {...parts}
      />
      {chosen && (
        <People
          // Read again whenever what the page counts has changed.
          version={JSON.stringify([link.id, link.syncedAt, counts])}
        />
      )}
      {stepUp.dialog}
    </>
  );
}

export default function MailingServicePage() {
  const { state, retry } = useLoad(loadMailingService);
  return (
    <Gate permission="engage.mailings.read" title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Send the people who agreed to hear from you to a service such as Mailchimp, and bring back who unsubscribes."
        breadcrumbs={[{ label: 'Communications', to: ENGAGE_PATH }, { label: TITLE }]}
      />
      <EngageSections />
      <WhenLoaded state={state} label="Loading the mailing service" retry={retry}>
        {(loaded) => <Loaded loaded={loaded} />}
      </WhenLoaded>
    </Gate>
  );
}
