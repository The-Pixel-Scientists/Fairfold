// SPDX-License-Identifier: AGPL-3.0-or-later

import { messages, modules } from '@pixel-scientists/domain/platform';
import type { ReadyModuleId } from '@pixel-scientists/domain/platform';
import { listModules, switchModule } from '@pixel-scientists/domain/platform/settings';
import { Button, Dialog, asProblem, useSession } from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';

interface ModuleState {
  module: ReadyModuleId;
  enabled: boolean;
}

const about: Record<ReadyModuleId, string> = {
  grants: 'Programmes, forms, applications, reviews and decisions.',
  crm: 'Contacts, organisations, relationships and consent.',
  assure: 'Checks on organisations before you award a grant.',
  forms: 'Forms you build once and use across your tools.',
  privacy: 'Requests for personal data, erasure and retention.',
  insight: 'Reports on your programmes and what they achieve.',
  impact: 'Outcomes, indicators and evidence of what your funding changes.',
  finance: 'Payee bank details, payment runs with approval, and the file for your bank.',
  governance: 'Boards, meetings, decisions and who may approve what.',
  engage: 'Mailings and stories, sent and published only with consent.',
  connect: 'API clients and signed webhooks for your own systems.',
  funds: 'Your funds and budgets, and which fund each award or project is paid from.',
  volunteers:
    'Roles, applications, checks, shifts, hours and expenses for people who give their time.',
  field: 'Records taken out on a phone, filled in without a signal and sent back.',
  passport:
    "Your organisation's details, people and policies, given once and shared with each funder you choose.",
  people: 'Vacancies, applications, shortlisting without names, interviews and offers.',
  membership:
    'Grades, joining and renewing, subscriptions, events for members and their development.',
  cases:
    'People you support: referrals, assessments, plans and notes, kept to those who need them.',
  atlas: 'Who funds what, and where, from open grants data, beside your own grants.',
  finder: 'The funders you might ask, the bids you write, who signs them off, and how they went.',
  fundraising:
    'Supporters, gifts, campaigns, thank-you letters and Gift Aid claims you send to HMRC.',
  dca: 'The work you do yourselves: projects, buying, contracts and help for grantees.',
};

function ModuleList({ initial }: { initial: readonly ModuleState[] }) {
  const { refresh } = useSession();
  const [states, setStates] = useState(initial);
  const [asking, setAsking] = useState<ReadyModuleId | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState('');

  async function change(module: ReadyModuleId, enabled: boolean) {
    if (pending) return;
    setPending(true);
    setProblem(null);
    setDone('');
    try {
      const answer = await callApi(switchModule, { body: { module, enabled } });
      setStates(answer.modules);
      setDone(`${modules[module].label} is now ${enabled ? 'on' : 'off'}.`);
      // What the session may do depends on the modules that are on, so read it again.
      await refresh().catch(() => undefined);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? messages.serviceFailed);
    } finally {
      setPending(false);
    }
  }

  const label = asking === null ? '' : modules[asking].label;

  return (
    <SettingsCard title="Available modules">
      <p className="text-body text-muted">
        Switch a module off to hide it from everyone at your organisation. Nothing is deleted.
      </p>
      <ul role="list" className="flex flex-col divide-y divide-divider">
        {states.map(({ module, enabled }) => (
          <li key={module} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex flex-col">
              <h3 className="text-body font-medium text-ink">
                {modules[module].label}{' '}
                <span className={enabled ? 'font-semibold text-success' : 'text-muted'}>
                  {enabled ? 'is on' : 'is off'}
                </span>
              </h3>
              <p className="text-body text-muted">{about[module]}</p>
            </div>
            {enabled ? (
              <Button
                aria-disabled={pending || undefined}
                onClick={() => {
                  setAsking(module);
                }}
              >
                Switch off {modules[module].label}
              </Button>
            ) : (
              <Button
                variant="primary"
                aria-disabled={pending || undefined}
                onClick={() => {
                  void change(module, true);
                }}
              >
                Switch on {modules[module].label}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      <p role="status" className="text-body font-medium text-success">
        {done}
      </p>
      <Dialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title={`Switch off ${label}?`}
        description={`Nobody at your organisation can use ${label} while it is off. Nothing is deleted: its data stays and returns when you switch ${label} on again.`}
        actions={
          <>
            <Button
              variant="primary"
              onClick={() => {
                const module = asking;
                setAsking(null);
                if (module !== null) void change(module, false);
              }}
            >
              Switch off {label}
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setAsking(null);
              }}
            >
              Keep {label} on
            </Button>
          </>
        }
      />
    </SettingsCard>
  );
}

const loadModules = () => callApi(listModules, {});

function Modules() {
  const { state, retry } = useLoad(loadModules);
  return (
    <WhenLoaded state={state} label="Loading modules" retry={retry}>
      {({ modules: list }) => <ModuleList initial={list} />}
    </WhenLoaded>
  );
}

/** Which modules are on for the funder. */
export default function ModulesPage() {
  return (
    <SettingsFrame title="Modules">
      <Modules />
    </SettingsFrame>
  );
}
