// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { Button, FormField, Input, Panel, Select } from '@pixel-scientists/ui';
import { GO_AHEAD, GoAhead } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  closeRightsRequest,
  extendRightsRequest,
  listRequestFiles,
  pauseRightsRequest,
  resumeRightsRequest,
} from '../../contracts/index.ts';
import type { RightsRequest } from '../../contracts/index.ts';
import { useNow, useRead, useZone } from '../hooks.ts';
import { loadMembers } from '../loaders.ts';
import { ActionDialog, Options, refuse, text } from '../parts.tsx';
import {
  closeWords,
  enteredText,
  extensionWords,
  formatDate,
  pauseWords,
  resumeWords,
  todayIn,
} from '../words.ts';

type Action = 'pause' | 'resume' | 'extend' | 'close';

const sentence = (words: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(words).map(([key, value]) => [
      key,
      value.charAt(0).toUpperCase() + value.slice(1),
    ]),
  );

const config = {
  pause: {
    title: 'Stop the clock',
    description:
      'Use this while you wait for proof of identity or for the person to clarify. The due date is not known until the clock restarts.',
    label: 'Why it stops',
    reasons: sentence(pauseWords),
  },
  resume: {
    title: 'Restart the clock',
    description: 'The request shows its due date again once the clock is running.',
    label: 'Why it restarts',
    reasons: sentence(resumeWords),
  },
  extend: {
    title: 'Extend deadline',
    description: 'A request can be extended once, by 1 or 2 months.',
    label: 'Why it needs longer',
    reasons: sentence(extensionWords),
  },
  close: {
    title: 'Close request',
    description: 'Closing ends the clock. A closed request cannot be changed.',
    label: 'How it ended',
    reasons: sentence(closeWords),
  },
} as const;

function describe(event: RightsRequest['clockEvents'][number]): string {
  switch (event.kind) {
    case 'paused':
      return `Clock stopped: ${pauseWords[event.reason]}`;
    case 'resumed':
      return `Clock restarted: ${resumeWords[event.reason]}`;
    case 'extended':
      return `Extended by ${String(event.months)} month${event.months === 1 ? '' : 's'}: ${extensionWords[event.reason]}`;
    case 'closed':
      return `Closed: ${closeWords[event.reason]}`;
  }
}

interface Props {
  request: RightsRequest;
  onChange: (request: RightsRequest) => void;
}

/** Each change to the clock is its own action with a reason, recorded against the member who makes it. */
export function ClockPanel({ request, onChange }: Props) {
  const zone = useZone();
  const today = todayIn(useNow(), zone);
  const team = useRead(loadMembers);
  const members = team.state.status === 'ready' ? team.state.value : null;
  const [goAhead, setGoAhead] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [last, setLast] = useState<Action>('pause');
  const { state } = request.clock;
  const shown = config[action ?? last];

  /** Who entered a change and when, where that is not the day given for it. */
  const entered = (event: RightsRequest['clockEvents'][number]) =>
    enteredText(
      {
        ...event,
        deadline: event.kind === 'closed' ? request.clock.dueOn : null,
        by: members?.find(({ id }) => id === event.membershipId)?.name ?? 'a team member',
      },
      zone,
    );

  /** Whether these kinds of request end with something done here, and nothing has been. */
  async function nothingDone(): Promise<boolean> {
    if (!['access', 'portability', 'erasure'].includes(request.kind)) return false;
    if (request.exportRequestId !== null || request.erasureRequestId !== null) return false;
    if (request.channel !== 'portal') return true;
    const { files } = await call(listRequestFiles, { params: { requestId: request.id } });
    return files.length === 0;
  }

  const start = (next: Action) => () => {
    setGoAhead(false);
    setLast(next);
    setAction(next);
  };

  async function send(data: FormData, idempotencyKey: string | undefined) {
    if (action === null) return;
    const params = { requestId: request.id };
    const on = text(data, 'on');
    const reason = text(data, 'reason');
    const stopping = text(data, 'stopMarketing');
    const key = idempotencyKey === undefined ? {} : { idempotencyKey };
    if (action === 'close' && reason === 'completed' && !goAhead && (await nothingDone())) {
      throw refuse(
        GO_AHEAD,
        'Nothing has been exported, handed over or erased for this request. Close it only if you answered it another way.',
      );
    }
    switch (action) {
      case 'pause':
        onChange(await call(pauseRightsRequest, { params, body: { on, reason }, ...key }));
        break;
      case 'resume':
        onChange(await call(resumeRightsRequest, { params, body: { on, reason }, ...key }));
        break;
      case 'close':
        onChange(
          await call(closeRightsRequest, {
            params,
            body: {
              on,
              reason,
              ...(stopping === '' ? {} : { stopMarketing: stopping === 'yes' }),
            },
            ...key,
          }),
        );
        break;
      case 'extend':
        onChange(
          await call(extendRightsRequest, {
            params,
            body: { on, reason, months: Number(text(data, 'months')) },
            ...key,
          }),
        );
        break;
    }
    setAction(null);
  }

  return (
    <Panel
      title="Clock"
      actions={
        state !== 'closed' && (
          <>
            {state === 'paused' ? (
              <Button onClick={start('resume')}>Restart the clock</Button>
            ) : (
              <Button onClick={start('pause')}>Stop the clock</Button>
            )}
            <Button onClick={start('extend')}>Extend deadline</Button>
            <Button onClick={start('close')}>Close request</Button>
          </>
        )
      }
    >
      {request.clockEvents.length === 0 ? (
        <p className="text-body text-muted">
          The clock has run since the request arrived. Nothing has changed it.
        </p>
      ) : (
        <ol className="flex flex-col gap-1.5 text-body">
          {request.clockEvents.map((event) => (
            <li key={`${event.kind}-${event.recordedAt}`}>
              <span className="font-medium">{formatDate(event.on)}</span> {describe(event)}
              {entered(event) !== null && (
                <span className="block text-muted">{entered(event)}.</span>
              )}
            </li>
          ))}
        </ol>
      )}
      <ActionDialog
        open={action !== null}
        onClose={() => {
          setAction(null);
        }}
        title={shown.title}
        description={shown.description}
        submit={shown.title}
        variant={action === 'close' ? 'danger' : 'primary'}
        fields={['on', 'months', 'reason', 'stopMarketing', GO_AHEAD]}
        action={send}
      >
        {(errorFor) => (
          <>
            <FormField label="Date" id="on" hint="The day it happened." error={errorFor('on')}>
              <Input name="on" type="date" defaultValue={today} max={today} />
            </FormField>
            {action === 'extend' && (
              <FormField label="Extend by" id="months" error={errorFor('months')}>
                <Select name="months" defaultValue="1">
                  <option value="1">1 month</option>
                  <option value="2">2 months</option>
                </Select>
              </FormField>
            )}
            <FormField label={shown.label} id="reason" error={errorFor('reason')}>
              <Select name="reason" defaultValue={Object.keys(shown.reasons)[0]}>
                <Options words={shown.reasons} />
              </Select>
            </FormField>
            {action === 'close' && request.kind === 'objection' && (
              <FormField
                label="Did they object to marketing?"
                id="stopMarketing"
                hint="If they did, all marketing to them stops when you close the request as completed. Only they can start it again."
                error={errorFor('stopMarketing')}
              >
                <Select name="stopMarketing" defaultValue="">
                  <Options
                    blank="Choose one"
                    words={{
                      yes: 'Yes, stop all marketing to them',
                      no: 'No, they objected to something else',
                    }}
                  />
                </Select>
              </FormField>
              )}
            {action === 'close' && (
              <GoAhead
                form={{ errorFor }}
                label="Close it as completed anyway"
                checked={goAhead}
                onChange={setGoAhead}
              />
            )}
          </>
        )}
      </ActionDialog>
    </Panel>
  );
}
