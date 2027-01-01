// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The page an agent sends a member to, to ask whether it may act for them
// (ADR 0048, ADR 0056). Its address carries what OAuth 2.1 puts there:
// who asks, where to send the answer and the agent's PKCE challenge.
//
// Nothing in the address is trusted. The server says whether the agent is
// registered and the return address is one of its own, and until it has,
// the page sends the browser nowhere: a request it cannot check gets an
// explanation instead. The member chooses the tools, confirms it is them,
// and is sent back with a code that only the agent can use.

import { idSchema } from '@pixel-scientists/domain';
import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  CheckboxGroup,
  EmptyState,
  ErrorSummary,
  LoadingState,
  Notice,
  PageHeader,
  PageHeading,
  Panel,
  useCan,
  useLoad,
  useSearch,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { SearchSchema } from '@pixel-scientists/ui';
import { useMemo, useState } from 'react';

import { authoriseAgent } from '../contracts/index.ts';
import type { Consent } from '../contracts/index.ts';
import { leaveFor } from './leave.ts';
import { loadConsent } from './loaders.ts';
import { useStepUp } from './parts.tsx';
import { INTEGRATIONS_PATH } from './paths.ts';
import { moduleWords } from './words.ts';

/** What an agent's request names, once it has the shape of one. */
interface Asked {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | undefined;
  /** The tools the agent asked for, and `personal`. Empty when it named none. */
  scope: readonly string[];
}

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const MAX_STATE = 500;
const MAX_ADDRESS = 400;

/**
 * Reads the OAuth parameters. A request that is not an authorisation code
 * request with an S256 challenge is refused here, in the page.
 */
const askedSchema: SearchSchema<Asked> = {
  safeParse(input) {
    const query = input as Record<string, string | string[] | undefined>;
    const one = (name: string): string | undefined => {
      const value = query[name];
      return typeof value === 'string' ? value : undefined;
    };
    const clientId = one('client_id');
    const redirectUri = one('redirect_uri');
    const codeChallenge = one('code_challenge');
    const state = one('state');
    const complete =
      one('response_type') === 'code' &&
      one('code_challenge_method') === 'S256' &&
      clientId !== undefined &&
      idSchema.safeParse(clientId).success &&
      redirectUri !== undefined &&
      redirectUri !== '' &&
      redirectUri.length <= MAX_ADDRESS &&
      codeChallenge !== undefined &&
      CHALLENGE.test(codeChallenge) &&
      // A value given twice is not one value.
      !Array.isArray(query['state']) &&
      (state === undefined || state.length <= MAX_STATE);
    if (!complete) return { success: false, error: null };
    return {
      success: true,
      data: {
        clientId,
        redirectUri,
        codeChallenge,
        state,
        scope: (one('scope') ?? '').split(' ').filter((word) => word !== ''),
      },
    };
  },
};

const CHOOSE = 'Choose at least one thing the agent may use.';

/** The site a return address is on, to show the member where they will be sent. */
function siteOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

/** The agent's return address with the member's refusal, as OAuth 2.1 has it. */
function refusalFor(asked: Asked, issuer: string): string {
  const url = new URL(asked.redirectUri);
  url.searchParams.set('error', 'access_denied');
  if (asked.state !== undefined) url.searchParams.set('state', asked.state);
  url.searchParams.set('iss', issuer);
  return url.href;
}

function Choice({ asked, consent }: { asked: Asked; consent: Consent }) {
  const stepUp = useStepUp();
  // A tool that carries personal data is offered only where an administrator allows that.
  const offered = consent.tools.filter((tool) => tool.carries === 'internal' || tool.personal);
  const [chosen, setChosen] = useState<string[]>(() => {
    const names = asked.scope.filter((word) => word !== 'personal');
    const personal = asked.scope.includes('personal');
    return offered
      .filter((tool) =>
        // Asking for changes is more than reading, so the member ticks it themselves unless the agent named it.
        tool.does === 'proposes' && !names.includes(tool.name)
          ? false
          : tool.carries === 'personal'
            ? personal && (names.length === 0 || names.includes(tool.name))
            : names.length === 0 || names.includes(tool.name),
      )
      .map((tool) => tool.name);
  });
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [pending, setPending] = useState(false);
  const personal = offered.some((tool) => tool.personal && chosen.includes(tool.name));
  const site = siteOf(asked.redirectUri);

  async function connect() {
    if (pending) return;
    if (chosen.length === 0) {
      setFailure(CHOOSE);
      setAttempt((count) => count + 1);
      return;
    }
    setPending(true);
    setFailure(null);
    try {
      const answer = await stepUp.run(() =>
        call(authoriseAgent, {
          body: {
            clientId: asked.clientId,
            redirectUri: asked.redirectUri,
            codeChallenge: asked.codeChallenge,
            tools: chosen,
            personal,
            ...(asked.state === undefined ? {} : { state: asked.state }),
          },
        }),
      );
      if (answer === null) return;
      setLeaving(true);
      leaveFor(answer.redirectTo);
    } catch (error) {
      setFailure(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      setAttempt((count) => count + 1);
    } finally {
      setPending(false);
    }
  }

  if (leaving) return <LoadingState label={`Sending you back to ${consent.client.name}`} />;

  if (offered.length === 0) {
    return (
      <EmptyState title="There is nothing for an agent to use yet">
        <p>
          Your organisation has not switched on any agent tools that your role can use. Ask an
          administrator to choose them under Integrations, then start again from{' '}
          {consent.client.name}.
        </p>
      </EmptyState>
    );
  }

  return (
    <Panel>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        {failure !== null && (
          <ErrorSummary key={attempt} errors={[{ fieldId: 'tools', message: failure }]} />
        )}
        <p>
          {consent.client.name} is asking to work in Fairfold for you. It sees only what you can
          already see, through the tools you choose here, and it changes nothing by itself: a change
          it asks for waits until a person decides. Each thing it reads or asks for is in the audit
          log under your name.
        </p>
        <CheckboxGroup
          legend="What it may use"
          id="tools"
          name="tools"
          values={chosen}
          onValuesChange={setChosen}
          options={offered.map((tool) => ({
            value: tool.name,
            label: `${tool.does === 'proposes' ? 'Ask for a change: ' : ''}${tool.title} (${moduleWords(tool.module)}${
              tool.carries === 'personal' ? ', carries personal data' : ''
            })`,
          }))}
          hint="Choose only what the agent needs. You can end the connection at any time under Integrations."
          error={failure === CHOOSE ? failure : undefined}
        />
        {personal && (
          <Notice tone="warning" title="This lets the agent see personal data">
            <p>
              The agent will be able to read names, contact details and other personal data that you
              can already see. Special category data never leaves Fairfold. Only agree if your
              organisation allows this agent to hold personal data.
            </p>
          </Notice>
        )}
        <p className="text-sm text-muted">
          The connection lasts up to 90 days and lapses if it goes unused for 30. After you choose,
          you are sent back to <span className="font-mono break-all">{site}</span>.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
            Connect {consent.client.name}
          </Button>
          <Button
            onClick={() => {
              setLeaving(true);
              leaveFor(refusalFor(asked, consent.issuer));
            }}
          >
            Do not connect
          </Button>
        </div>
      </form>
      {stepUp.dialog}
    </Panel>
  );
}

function Request({ asked }: { asked: Asked }) {
  const query = useMemo(
    () => ({ clientId: asked.clientId, redirectUri: asked.redirectUri }),
    [asked.clientId, asked.redirectUri],
  );
  const { state, retry } = useLoad(loadConsent, query);
  const name = state.status === 'ready' ? state.value.client.name : null;
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={name === null ? 'Connect an AI agent' : `Connect ${name}?`}
        breadcrumbs={[{ label: 'Integrations', to: INTEGRATIONS_PATH }]}
      />
      <WhenLoaded state={state} label="Checking the agent" retry={retry}>
        {(consent) => <Choice asked={asked} consent={consent} />}
      </WhenLoaded>
    </div>
  );
}

function Stopped({ title, children }: { title: string; children: string }) {
  return (
    <div className="flex flex-col gap-stack">
      <PageHeading>Connect an AI agent</PageHeading>
      <EmptyState title={title}>
        <p>{children}</p>
      </EmptyState>
    </div>
  );
}

/** The consent page. The server is asked nothing for someone who may not connect an agent, or for a request with parts missing. */
export default function AuthorisePage() {
  const asked = useSearch(askedSchema);
  const allowed = useCan('connect.agents.authorise');
  if (!allowed) {
    return (
      <Stopped title="You cannot connect an agent">
        Your role does not let you connect an AI agent. Ask an administrator at your organisation if
        you need to.
      </Stopped>
    );
  }
  if (!asked.success) {
    return (
      <Stopped title="This request is not complete">
        The agent sent you here without everything needed to connect it safely. Go back to the agent
        and start again. If it keeps happening, tell whoever provides the agent that it must send an
        authorisation code request with an S256 code challenge.
      </Stopped>
    );
  }
  return <Request asked={asked.data} />;
}
