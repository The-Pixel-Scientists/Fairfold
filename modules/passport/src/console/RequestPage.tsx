// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Link,
  Notice,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { SummaryItem } from '@pixel-scientists/ui';
import { useState } from 'react';

import { cancelRequest, makeCode } from '../contracts/index.ts';
import type { ProfileRequest } from '../contracts/index.ts';
import { AskedList } from './Asked.tsx';
import { loadRequest } from './loaders.ts';
import { ConfirmDialog, Gate, LinkButton, Said, useParam } from './Page.tsx';
import {
  applicationPath,
  crmOrganisationPath,
  PASSPORT_PATH,
  receivedPath,
  REQUESTS_PATH,
} from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { formatDay, requestStatusWords } from './words.ts';

/** A code in groups of 5, easier to read out. The organisation may type it with or without the gaps. */
const grouped = (code: string) => code.replace(/(.{5})(?=.)/g, '$1 ');

function CodePanel({ request }: { request: ProfileRequest }) {
  const [code, setCode] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const make = async () => {
    const made = await call(makeCode, { params: { requestId: request.id } });
    setCode(made.code);
    setAsking(false);
  };
  return (
    <Panel title="Code for the organisation">
      {code === null ? (
        <>
          <p className="text-body text-ink">
            The organisation enters a code in its own Fairfold workspace to open this request. A
            code is shown once and works once, until {formatDay(request.closesOn)}.
          </p>
          <div>
            <Button
              variant="primary"
              onClick={() => {
                setAsking(true);
              }}
            >
              Make a code
            </Button>
          </div>
        </>
      ) : (
        <Notice tone="success" title="Copy this code now. It is not shown again.">
          <p className="font-mono text-lg tracking-wider break-words text-ink">{grouped(code)}</p>
          <p>
            Give it only to someone you know works for the organisation. If it is lost, come back
            here and make another.
          </p>
        </Notice>
      )}
      {asking && (
        <ConfirmDialog
          title="Make a code?"
          description="Any code made for this request before stops working."
          submit="Make a code"
          action={make}
          onClose={() => {
            setAsking(false);
          }}
        />
      )}
    </Panel>
  );
}

function OneRequest({
  request,
  onChanged,
}: {
  request: ProfileRequest;
  onChanged: (words: string) => void;
}) {
  const ask = useCan('passport.requests.manage');
  const crm = useCan('crm.records.read');
  const grants = useCan('grants.applications.read');
  const [cancelling, setCancelling] = useState(false);
  const status = requestStatusWords[request.status];
  const open = request.status === 'open';
  const name = request.organisationName ?? 'Name not on record';
  const facts: SummaryItem[] = [
    {
      term: 'Organisation',
      value: crm ? <Link to={crmOrganisationPath(request.organisationId)}>{name}</Link> : name,
    },
    ...(request.applicationId === null
      ? []
      : [
          {
            term: 'Application',
            value: grants ? (
              <Link to={applicationPath(request.applicationId)}>Open the application</Link>
            ) : (
              'Made for an application'
            ),
          },
        ]),
    { term: 'What it is for', value: request.purpose },
    { term: 'Status', value: <Tag tone={status.tone}>{status.label}</Tag> },
    { term: 'Asked', value: formatDay(request.madeAt) },
    ...(request.answeredAt === null
      ? [{ term: 'Closes', value: formatDay(request.closesOn) }]
      : [{ term: 'Answered', value: formatDay(request.answeredAt) }]),
  ];
  return (
    <>
      {request.receivedId !== null && (
        <Notice
          tone="success"
          title="Their profile is here"
          action={<LinkButton to={receivedPath(request.receivedId)}>Read their profile</LinkButton>}
        >
          You have your own copy of what they sent.
        </Notice>
      )}
      {open && request.opened && (
        <Notice title="They have opened it">
          {request.askedAgain
            ? 'It went straight to them, as they have shared with you before. They are choosing what to send.'
            : 'The code has been used. They are choosing what to send.'}
        </Notice>
      )}
      {open && !request.opened && ask && <CodePanel request={request} />}
      <Panel
        title="The request"
        actions={
          open &&
          ask && (
            <Button
              onClick={() => {
                setCancelling(true);
              }}
            >
              Cancel request
            </Button>
          )
        }
      >
        <SummaryList items={facts} />
      </Panel>
      <Panel title="What you asked for">
        <AskedList asked={request} />
      </Panel>
      {cancelling && (
        <ConfirmDialog
          title="Cancel this request?"
          description="They can no longer answer it, and any code for it stops working."
          submit="Cancel request"
          tone="danger"
          action={async () => {
            await call(cancelRequest, { params: { requestId: request.id } });
            setCancelling(false);
            onChanged('Request cancelled.');
          }}
          onClose={() => {
            setCancelling(false);
          }}
        />
      )}
    </>
  );
}

function Page() {
  const requestId = useParam('requestId');
  const { state, retry } = useLoad(loadRequest, requestId);
  const [notice, setNotice] = useState('');
  const title =
    state.status === 'ready'
      ? `Request to ${state.value.organisationName ?? 'an organisation'}`
      : 'Request';
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Profiles we asked for', to: REQUESTS_PATH },
          { label: title },
        ]}
      />
      <SectionNav />
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading the request" retry={retry}>
        {(request) => (
          <OneRequest
            request={request}
            onChanged={(words) => {
              setNotice(words);
              retry();
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function RequestPage() {
  return (
    <Gate permission="passport.received.read" title="Request">
      <Page />
    </Gate>
  );
}
