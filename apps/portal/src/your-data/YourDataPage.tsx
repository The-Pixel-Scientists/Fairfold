// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where someone asks about the data a funder holds on them (#398, ADR 0070).
// They confirm it is them as they send it, which is the identity check. What
// they type stays in this page until then: never in storage or the address.

import {
  listPortalRequests,
  requestKinds,
  sendPortalRequest,
} from '@pixel-scientists/privacy/contracts';
import type { PortalRequestList } from '@pixel-scientists/privacy/contracts';
import {
  Button,
  ErrorSummary,
  FormField,
  Link,
  Notice,
  RadioGroup,
  Tag,
  Textarea,
  useLeaveGuard,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import { useStepUp } from '../account/useStepUp.tsx';
import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { Screen } from '../auth/Screen.tsx';
import { useFunderName } from '../funder.tsx';
import { standaloneLink } from '../links.ts';
import { homeCrumb, ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { PROFILE_PATH } from '../paths.ts';
import { yourDataRequestPath } from './paths.ts';
import { dayOf, rights, statusWords, whenAnswered } from './words.ts';

const TITLE = 'Your data and your rights';
const read = () => callApi(listPortalRequests, {});

function Sent({ requests }: { requests: PortalRequestList['requests'] }) {
  return (
    <Block title="What you have asked for">
      <ul role="list" className="flex flex-col gap-4">
        {requests.map((request) => (
          <li
            key={request.id}
            className="flex flex-col gap-1 rounded-lg border border-divider bg-surface p-5"
          >
            <h3 className="text-lg font-semibold">
              <Link to={yourDataRequestPath(request.id)} className={standaloneLink}>
                {rights[request.kind].title}
              </Link>
            </h3>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-muted">
              <Tag tone={statusWords[request.clock.state].tone}>
                {statusWords[request.clock.state].words}
              </Tag>
              <span>Sent on {dayOf(request.receivedOn)}.</span>
              {request.clock.state !== 'closed' && <span>{whenAnswered(request.clock)}.</span>}
            </p>
          </li>
        ))}
      </ul>
    </Block>
  );
}

function Ask({ funder, staffCheck }: { funder: string; staffCheck: boolean }) {
  const navigate = useNavigate();
  const stepUp = useStepUp();
  const [kind, setKind] = useState('');
  const [summary, setSummary] = useState('');
  const [sentId, setSentId] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  useLeaveGuard(
    sentId === null && summary.trim() !== '',
    'You have not sent your request. If you leave this page, it is thrown away.',
  );
  useEffect(() => {
    if (sentId !== null) navigate(`${yourDataRequestPath(sentId)}?sent=yes`);
  }, [sentId, navigate]);

  const form = useSubmit(['kind', 'summary'], async () => {
    key.current ??= crypto.randomUUID();
    const idempotencyKey = key.current;
    const made = await stepUp.run(() =>
      callApi(sendPortalRequest, { body: { kind: kind, summary } }, { idempotencyKey }),
    );
    if (made !== null) setSentId(made.id);
  });

  return (
    <Block title="Make a request">
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-6">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <RadioGroup
          legend="What do you want?"
          name="kind"
          id="kind"
          value={kind}
          onValueChange={(value) => {
            key.current = null;
            setKind(value);
          }}
          options={requestKinds.map((value) => ({
            value,
            label: rights[value].choice,
            hint: rights[value].hint,
          }))}
          error={form.errorFor('kind')}
        />
        <FormField
          id="summary"
          label="Tell them more"
          hint="Say what you want in your own words. If you mean one application or one email, say which: it is quicker to find."
          error={form.errorFor('summary')}
        >
          <Textarea
            rows={5}
            value={summary}
            autoComplete="off"
            onChange={(event) => {
              key.current = null;
              setSummary(event.currentTarget.value);
            }}
          />
        </FormField>
        <p className="text-body text-muted">
          We ask for your password as you send it, so that nobody else can ask for your data.
          {staffCheck && ` ${funder} may also ask you to show who you are.`}
        </p>
        <div>
          <Button
            type="submit"
            variant="primary"
            className="w-full sm:w-auto"
            aria-disabled={form.pending || undefined}
          >
            Send request
          </Button>
        </div>
      </form>
      {stepUp.dialog}
    </Block>
  );
}

function YourData() {
  const funder = useFunderName() ?? 'The funder';
  const { read: state, retry } = useRead(read);
  const own = state.status === 'ready' ? state.data.setting.introduction : '';
  return (
    <ReadPage
      title={TITLE}
      breadcrumbs={[homeCrumb, { label: TITLE }]}
      intro={
        own === '' ? (
          <p>
            You can ask {funder} what it holds about you, and ask it to correct or delete it. It is
            free, and it does not affect your applications. You should hear back within a month.
          </p>
        ) : (
          <p className="whitespace-pre-line">{own}</p>
        )
      }
      read={state}
      retry={retry}
    >
      {({ setting, requests }) => (
        <>
          {requests.length > 0 && <Sent requests={requests} />}
          {setting.takesRequests ? (
            <Ask funder={funder} staffCheck={setting.staffCheck} />
          ) : (
            <Notice tone="info" title="You cannot send a request here">
              <p>
                {funder} takes these requests another way. Its privacy notice says how. You have the
                same rights whichever way you ask.
              </p>
            </Notice>
          )}
          <p className="max-w-prose text-body text-ink">
            To change your name or contact details, go to{' '}
            <Link to={PROFILE_PATH} className="underline">
              Your details
            </Link>
            . There is no need to ask.
          </p>
        </>
      )}
    </ReadPage>
  );
}

export default function YourDataPage() {
  return (
    <Screen kind="applicant">
      <YourData />
    </Screen>
  );
}
