// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Link,
  LongText,
  Notice,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
  useCan,
  useRecordTitle,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { getRightsRequest, updateRightsRequest } from '../../contracts/index.ts';
import type { RightsRequest } from '../../contracts/index.ts';
import { RequestHistory } from '../History.tsx';
import { PersonHold } from '../holds/PersonHold.tsx';
import { useNow, useRead, useZone } from '../hooks.ts';
import { loadPersonName } from '../loaders.ts';
import { ActionDialog, Reading, text } from '../parts.tsx';
import { viewPath } from '../paths.ts';
import {
  channelWords,
  clockText,
  formatDate,
  identityWords,
  kindWords,
  stateTone,
  stateWords,
  todayIn,
} from '../words.ts';
import { ClockPanel } from './ClockPanel.tsx';
import { FilesPanel } from './FilesPanel.tsx';
import { MessagesPanel } from './MessagesPanel.tsx';
import { REQUEST_FIELDS, RequestFields } from './RequestFields.tsx';
import { SubjectPanel } from './SubjectPanel.tsx';
import { TasksPanel } from './TasksPanel.tsx';

const loadRequest = (requestId: string) => call(getRightsRequest, { params: { requestId } });

interface Props {
  request: RightsRequest;
  onChange: (request: RightsRequest) => void;
  reload: () => void;
}

function Request({ request, onChange, reload }: Props) {
  const zone = useZone();
  const today = todayIn(useNow(), zone);
  const name = useRead(loadPersonName, request.personId);
  const person = name.state.status === 'ready' ? name.state.value : null;
  const [editing, setEditing] = useState(false);
  const canHold = useCan('privacy.holds.manage');
  const { clock } = request;
  // Every request's tab read the same. The kind and the day it came tell them apart
  // without putting a person's name in the browser's history.
  useRecordTitle(`${kindWords[request.kind]} request received ${formatDate(request.receivedOn)}`);
  const fromPortal = request.channel === 'portal';

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        breadcrumbs={[
          { label: 'Data protection requests', to: viewPath('requests') },
          { label: `${kindWords[request.kind]} request` },
        ]}
        title={`${kindWords[request.kind]} request`}
        eyebrow={<Tag tone={stateTone[clock.state]}>{stateWords[clock.state]}</Tag>}
        description={clockText(clock, today, request.clockEvents, zone)}
        actions={
          <Button
            onClick={() => {
              setEditing(true);
            }}
          >
            Edit request
          </Button>
        }
      />
      {clock.state === 'paused' && (
        <Notice tone="warning" title="The clock is stopped">
          <p>The due date is not known until the clock restarts.</p>
        </Notice>
      )}
      <Panel title="Details">
        <SummaryList
          items={[
            { term: 'Person', value: person ?? 'Name not available' },
            { term: 'Received', value: formatDate(request.receivedOn) },
            { term: 'How it arrived', value: channelWords[request.channel] },
            {
              term: 'Identity check',
              value:
                fromPortal && request.identityCheck === 'verified'
                  ? 'Verified: they confirmed their sign-in to send it'
                  : identityWords[request.identityCheck],
            },
            {
              term: fromPortal ? 'What they wrote' : 'Summary',
              value: (
                <LongText as="span" lines={6} label="the summary">
                  {request.summary}
                </LongText>
              ),
            },
            {
              term: 'Consent history',
              value: (
                <Link to={viewPath('consent', request.personId)} className="underline">
                  View consent history
                </Link>
              ),
            },
            ...(canHold
              ? [
                  {
                    term: 'Legal hold',
                    value: <PersonHold personId={request.personId} name={person} />,
                  },
                ]
              : []),
          ]}
        />
      </Panel>
      <ClockPanel request={request} onChange={onChange} />
      {fromPortal && (
        // A change of kind writes the person a message, so the panel is read again.
        <MessagesPanel key={request.kind} requestId={request.id} person={person} />
      )}
      <TasksPanel requestId={request.id} />
      <SubjectPanel request={request} person={person} onStarted={reload} />
      {fromPortal && <FilesPanel request={request} person={person} />}
      <RequestHistory
        key={`${request.kind}-${request.identityCheck}-${request.summary}-${String(request.clockEvents.length)}`}
        requestId={request.id}
      />
      <ActionDialog
        open={editing}
        onClose={() => {
          setEditing(false);
        }}
        title="Edit request"
        submit="Save request"
        fields={REQUEST_FIELDS}
        record={request}
        action={async (data, _key, opened) => {
          onChange(
            await opened((options) =>
              call(
                updateRightsRequest,
                {
                  params: { requestId: request.id },
                  body: {
                    kind: text(data, 'kind'),
                    channel: text(data, 'channel'),
                    identityCheck: text(data, 'identityCheck'),
                    summary: fromPortal ? request.summary : text(data, 'summary'),
                  },
                },
                options,
              ),
            ),
          );
          setEditing(false);
        }}
      >
        {(errorFor) => <RequestFields errorFor={errorFor} initial={request} />}
      </ActionDialog>
    </div>
  );
}

export function RequestPage({ requestId }: { requestId: string }) {
  const { state, reload, set } = useRead(loadRequest, requestId);
  return (
    <Reading state={state} label="Loading request" retry={reload}>
      {(request) => <Request request={request} onChange={set} reload={reload} />}
    </Reading>
  );
}
