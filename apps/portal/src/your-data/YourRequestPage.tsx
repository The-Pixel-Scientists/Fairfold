// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One request about someone's own data (#398, ADR 0070): what is happening
// with it, any files handed over, the messages both ways, and a way to withdraw it. No member of
// staff is named. The emails about it link here.

import {
  downloadPortalRequestFile,
  getPortalRequest,
  openPortalRequestFile,
  withdrawPortalRequest,
  writePortalMessage,
} from '@pixel-scientists/privacy/contracts';
import type { PortalRequest } from '@pixel-scientists/privacy/contracts';
import { apiBasePath } from '@pixel-scientists/domain/api';
import { fileTypeLabels } from '@pixel-scientists/domain/files';
import {
  Button,
  Dialog,
  ErrorSummary,
  FormField,
  Notice,
  SummaryList,
  Tag,
  Textarea,
  asProblem,
  useLeaveGuard,
  useParams,
  useSearch,
  useSubmit,
  useTenantTimeZone,
  useWording,
} from '@pixel-scientists/ui';
import type { SearchSchema } from '@pixel-scientists/ui';
import { useCallback, useRef, useState } from 'react';

import { useStepUp } from '../account/useStepUp.tsx';
import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { Screen } from '../auth/Screen.tsx';
import { useFunderName } from '../funder.tsx';
import { homeCrumb, ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { YOUR_DATA_PATH } from './paths.ts';
import { dayOf, rights, statusWords, ukTimeOf, whatHappens } from './words.ts';

const justSent: SearchSchema<boolean> = {
  safeParse: (input) => ({
    success: true,
    data: (input as Record<string, unknown>)['sent'] === 'yes',
  }),
};

const size = (bytes: number): string =>
  bytes < 1_000_000
    ? `${String(Math.max(1, Math.round(bytes / 1000)))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;

/** Starts the browser's own download, as a link would. */
function save(requestId: string, file: PortalRequest['files'][number]) {
  const link = document.createElement('a');
  link.href = `${apiBasePath}${downloadPortalRequestFile.path
    .replace(':requestId', encodeURIComponent(requestId))
    .replace(':fileId', encodeURIComponent(file.id))}`;
  link.download = file.name;
  link.click();
}

function Files({ request, funder }: { request: PortalRequest; funder: string }) {
  const stepUp = useStepUp();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');
  async function download(file: PortalRequest['files'][number]) {
    if (pending) return;
    setPending(true);
    setProblem('');
    try {
      const params = { requestId: request.id, fileId: file.id };
      const confirmed = await stepUp.run(async () => {
        await callApi(openPortalRequestFile, { params });
        return true;
      });
      if (confirmed !== null) save(request.id, file);
    } catch (error) {
      setProblem(
        asProblem(error)?.status === 404
          ? `${file.name} is no longer here. Write to ${funder} below to ask for it again.`
          : (asProblem(error)?.detail ??
              'The file did not download. Check that you are online, then try again.'),
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <Block title="Files for you">
      <p className="max-w-prose text-body text-ink">
        {funder} has sent you {request.files.length === 1 ? 'this file' : 'these files'}. We ask you
        to confirm it is you first, because of what may be in{' '}
        {request.files.length === 1 ? 'it' : 'them'}.
      </p>
      <ul role="list" className="flex flex-col gap-4">
        {request.files.map((file) => (
          <li
            key={file.id}
            className="flex flex-col gap-3 rounded-lg border border-divider bg-surface p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
          >
            <div className="flex flex-col gap-1">
              <h3 className="text-body font-semibold [overflow-wrap:anywhere] text-ink">
                {file.name}
              </h3>
              <p className="text-body text-muted">
                {fileTypeLabels[file.type]}, {size(file.bytes)}. Here until {dayOf(file.until)}.
              </p>
            </div>
            <Button
              variant="primary"
              className="w-full shrink-0 sm:w-auto"
              aria-disabled={pending || undefined}
              onClick={() => {
                void download(file);
              }}
            >
              Download <span className="sr-only">{file.name}</span>
            </Button>
          </li>
        ))}
      </ul>
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
      {stepUp.dialog}
    </Block>
  );
}

function Messages({ request, funder }: { request: PortalRequest; funder: string }) {
  const zone = useTenantTimeZone();
  if (request.messages.length === 0) {
    return (
      <p className="max-w-prose text-body text-ink">
        There are no messages yet. We will email you when {funder} writes.
      </p>
    );
  }
  return (
    <ol role="list" className="flex flex-col gap-4">
      {request.messages.map((message) => (
        <li
          key={message.id}
          className="flex flex-col gap-2 rounded-lg border border-divider bg-surface p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="text-body font-semibold text-ink">
              {message.side === 'person' ? 'You' : funder}
            </h3>
            <time dateTime={message.sentAt} className="text-sm text-muted">
              {ukTimeOf(message.sentAt, zone)}
            </time>
          </div>
          <p className="max-w-prose text-body [overflow-wrap:anywhere] whitespace-pre-line text-ink">
            {message.body}
          </p>
        </li>
      ))}
    </ol>
  );
}

function Write({
  request,
  funder,
  onChange,
}: {
  request: PortalRequest;
  funder: string;
  onChange: (request: PortalRequest) => void;
}) {
  const [body, setBody] = useState('');
  const [sent, setSent] = useState(false);
  const key = useRef<string | null>(null);
  useLeaveGuard(
    body.trim() !== '',
    'You have not sent your message. If you leave this page, it is thrown away.',
  );
  const form = useSubmit(['body'], async () => {
    setSent(false);
    key.current ??= crypto.randomUUID();
    const next = await callApi(
      writePortalMessage,
      { params: { requestId: request.id }, body: { body } },
      { idempotencyKey: key.current },
    );
    key.current = null;
    setBody('');
    setSent(true);
    onChange(next);
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField id="body" label={`Write to ${funder}`} error={form.errorFor('body')}>
        <Textarea
          rows={5}
          value={body}
          autoComplete="off"
          onChange={(event) => {
            key.current = null;
            setBody(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap items-center gap-4">
        <Button
          type="submit"
          variant="primary"
          className="w-full sm:w-auto"
          aria-disabled={form.pending || undefined}
        >
          Send message
        </Button>
        <p role="status" className="text-body font-medium text-ink empty:hidden">
          {sent ? 'Message sent' : ''}
        </p>
      </div>
    </form>
  );
}

function Withdraw({
  request,
  funder,
  onChange,
}: {
  request: PortalRequest;
  funder: string;
  onChange: (request: PortalRequest) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');
  async function withdraw() {
    if (pending) return;
    setPending(true);
    setProblem('');
    try {
      onChange(await callApi(withdrawPortalRequest, { params: { requestId: request.id } }));
      setAsking(false);
    } catch (error) {
      setProblem(
        asProblem(error)?.detail ??
          'Your request was not withdrawn. Check that you are online, then try again.',
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <Block title="Changed your mind?">
      <p className="max-w-prose text-body text-ink">
        If you no longer want this, withdraw it and {funder} stops work on it. You can ask again
        whenever you like.
      </p>
      <div>
        <Button
          className="w-full sm:w-auto"
          onClick={() => {
            setAsking(true);
          }}
        >
          Withdraw this request
        </Button>
      </div>
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title="Withdraw this request?"
        description={`${funder} will stop work on it. You cannot open it again, but you can send a new one.`}
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setAsking(false);
              }}
            >
              Keep it
            </Button>
            <Button
              variant="danger"
              aria-disabled={pending || undefined}
              onClick={() => {
                void withdraw();
              }}
            >
              Withdraw request
            </Button>
          </>
        }
      >
        <p role="alert" className="text-body font-medium text-danger empty:hidden">
          {problem}
        </p>
      </Dialog>
    </Block>
  );
}

function Request({ initial, funder }: { initial: PortalRequest; funder: string }) {
  const [request, setRequest] = useState(initial);
  const word = useWording();
  const search = useSearch(justSent);
  const { state } = request.clock;
  const open = state !== 'closed';
  const refused = request.clockEvents.some(
    ({ kind, reason }) => kind === 'closed' && reason === 'refused',
  );
  return (
    <>
      {search.success && search.data && open && (
        <Notice tone="success" title="Your request has been sent">
          <p>
            {funder} has it. We will email you when they write, and you can follow it on this page.
          </p>
        </Notice>
      )}
      <Block title="What is happening">
        <p>
          <Tag tone={statusWords[state].tone}>{statusWords[state].words}</Tag>
        </p>
        <p className="max-w-prose text-body text-ink">
          {whatHappens(request, funder, word('regulator.name'))}
        </p>
        <SummaryList
          items={[
            { term: 'Sent', value: dayOf(request.receivedOn) },
            {
              term: 'What you asked',
              value: (
                <span className="[overflow-wrap:anywhere] whitespace-pre-line">
                  {request.summary}
                </span>
              ),
            },
          ]}
        />
        {(state === 'overdue' || refused || request.kind === 'complaint') && (
          <p className="max-w-prose text-body text-ink">
            If you are not happy with how this was handled, you can{' '}
            <a href={word('regulator.complaints')} className="text-link underline">
              complain to the {word('regulator.name')}
            </a>
            . It is free.
          </p>
        )}
      </Block>
      {request.files.length > 0 && <Files request={request} funder={funder} />}
      <Block title="Messages">
        <Messages request={request} funder={funder} />
        {open && <Write request={request} funder={funder} onChange={setRequest} />}
      </Block>
      {open && <Withdraw request={request} funder={funder} onChange={setRequest} />}
    </>
  );
}

function YourRequest() {
  const { requestId = '' } = useParams();
  const funder = useFunderName() ?? 'The funder';
  const load = useCallback(() => callApi(getPortalRequest, { params: { requestId } }), [requestId]);
  const { read, retry } = useRead(load);
  const title = read.status === 'ready' ? rights[read.data.kind].title : 'Your request';
  return (
    <ReadPage
      title={title}
      breadcrumbs={[
        homeCrumb,
        { label: 'Your data and your rights', to: YOUR_DATA_PATH },
        { label: title },
      ]}
      read={read}
      retry={retry}
      missing={{
        text: 'We could not find this request. It may have been sent from another account.',
        to: YOUR_DATA_PATH,
        link: 'See your requests',
      }}
    >
      {(request) => <Request key={request.id} initial={request} funder={funder} />}
    </ReadPage>
  );
}

export default function YourRequestPage() {
  return (
    <Screen kind="applicant">
      <YourRequest />
    </Screen>
  );
}
