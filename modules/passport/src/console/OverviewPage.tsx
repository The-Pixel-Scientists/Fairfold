// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Meter,
  Notice,
  PageHeader,
  Panel,
  Stats,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { confirmProfile, startProfile } from '../contracts/index.ts';
import type { OrganisationProfile, Todo } from '../contracts/index.ts';
import { FiguresChart } from './Figures.tsx';
import { loadProfile, loadRequests } from './loaders.ts';
import { LinkButton, Said } from './Page.tsx';
import { NEW_REQUEST_PATH, PROFILE_PATH, REQUESTS_PATH, SHARES_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';
import { SectionNav } from './SectionNav.tsx';
import { count, formatDay, requestStatusWords, todoWords } from './words.ts';

function StartForm({ onStarted }: { onStarted: () => void }) {
  const [name, setName] = useState('');
  const form = useSubmit(
    ['name'],
    naming(topField, async () => {
      await call(startProfile, { body: { name } });
      onStarted();
    }),
  );
  return (
    <Panel title="Start your organisation's profile">
      <p className="max-w-prose text-body text-ink">
        Give your details, people, policies, accounts and bank evidence once, and use them each time
        you apply. You decide what each funder sees, and nothing goes to anyone until you approve
        it.
      </p>
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-xl flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <FormField
          id="name"
          label="Your organisation's name"
          hint="As it is on the register, or in your governing document."
          error={form.errorFor('name')}
        >
          <Input
            value={name}
            autoComplete="organization"
            onChange={(event) => {
              setName(event.currentTarget.value);
            }}
          />
        </FormField>
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Start the profile
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function TodoList({ todo, onConfirm }: { todo: readonly Todo[]; onConfirm: (() => void) | null }) {
  if (todo.length === 0) {
    return (
      <Notice tone="success" title="Nothing needs doing">
        Your profile is ready to share. Anything that needs you shows here.
      </Notice>
    );
  }
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {todo.map((item) => {
        const { title, detail, to } = todoWords(item);
        return (
          <li
            key={`${item.kind}-${item.id ?? ''}`}
            className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0"
          >
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-body font-medium break-words text-ink">
                {to === null ? title : <Link to={to}>{title}</Link>}
              </p>
              <p className="text-sm wrap-anywhere text-muted">{detail}</p>
            </div>
            {item.kind === 'not_confirmed' && onConfirm !== null && (
              <Button onClick={onConfirm}>It is all right today</Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function OwnProfile({
  profile,
  onChanged,
}: {
  profile: OrganisationProfile;
  onChanged: (words: string) => void;
}) {
  const manage = useCan('passport.profile.manage');
  const [problem, setProblem] = useState('');
  const { details, documents, todo, ready, years } = profile;

  if (details === null) {
    return manage ? (
      <StartForm
        onStarted={() => {
          onChanged('Profile started. Work down the list below.');
        }}
      />
    ) : (
      <Panel title="Your organisation's profile">
        <p className="text-body text-ink">
          Nobody has started one yet. An administrator can, from this page.
        </p>
      </Panel>
    );
  }

  async function confirm() {
    setProblem('');
    try {
      await call(confirmProfile, {});
      onChanged('Confirmed. We will ask again in a year.');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  const inUse = documents.filter(({ archived }) => !archived);
  const out = inUse.filter(({ state }) => state === 'run_out').length;
  const soon = inUse.filter(({ state }) => state === 'running_out').length;
  const waiting = todo.filter(({ kind }) => kind === 'share_waiting').length;
  return (
    <>
      <Said notice="" problem={problem} />
      <Stats
        label="Your profile"
        items={[
          {
            label: 'Requests waiting for you',
            value: waiting,
            detail: <Link to={SHARES_PATH}>See shares</Link>,
          },
          {
            label: 'Documents in use',
            value: inUse.length,
            detail: out === 0 ? 'None has run out' : `${count(out, 'has', 'have')} run out`,
          },
          { label: 'Running out soon', value: soon },
          {
            label: 'Last confirmed',
            value: details.confirmedAt === null ? 'Never' : formatDay(details.confirmedAt),
          },
        ]}
      />
      <Panel title="What needs doing">
        <Meter
          label="Of what funders usually ask for"
          value={ready.done}
          max={ready.of}
          valueText={`${String(ready.done)} of ${String(ready.of)} ready`}
          tone={ready.done === ready.of ? 'success' : 'accent'}
        />
        <TodoList todo={todo} onConfirm={manage ? () => void confirm() : null} />
      </Panel>
      {years.length > 1 && <FiguresChart years={years} />}
    </>
  );
}

const loadCounts = () => loadRequests(null);

/** How the profiles asked of others stand. */
function Asked() {
  const { state } = useLoad(loadCounts);
  // An organisation is chosen from the shared record, so asking takes a role that can read it.
  const [manage, reads] = [useCan('passport.requests.manage'), useCan('party.records.read')];
  const ask = manage && reads;
  if (state.status !== 'ready') return null;
  const { counts, items } = state.value;
  return (
    <Panel
      title="Profiles you asked for"
      actions={ask && <LinkButton to={NEW_REQUEST_PATH}>Ask an organisation</LinkButton>}
    >
      {items.length === 0 ? (
        <p className="max-w-prose text-body text-ink">
          Ask an organisation that keeps a profile to share it, for an application or before you
          visit. You get your own copy, which their later changes never touch.
        </p>
      ) : (
        <>
          <Stats
            label="Profiles you asked for"
            items={counts
              .filter(({ status, count: many }) => many > 0 || status === 'open')
              .map(({ status, count: many }) => ({
                label: requestStatusWords[status].label,
                value: many,
              }))}
          />
          <p className="text-body">
            <Link to={REQUESTS_PATH}>See every request</Link>
          </p>
        </>
      )}
    </Panel>
  );
}

function Own() {
  const { state, retry } = useLoad(loadProfile);
  const [notice, setNotice] = useState('');
  return (
    <>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading your profile" retry={retry}>
        {(profile) => (
          <OwnProfile
            profile={profile}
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

/** What needs doing on both sides: the organisation's own profile, and the ones it asked for. */
export default function OverviewPage() {
  const own = useCan('passport.profile.read');
  const received = useCan('passport.received.read');
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Organisation Profile"
        description="Your organisation's details, given once and shared by choice, and the profiles other organisations have shared with you."
        actions={own && <LinkButton to={PROFILE_PATH}>Open our profile</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      {own && <Own />}
      {received && <Asked />}
    </div>
  );
}
