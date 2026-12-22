// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  Button,
  EmptyState,
  Link,
  LoadingState,
  PageHeading,
  useCan,
} from '@pixel-scientists/ui';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { Screen } from '../../auth/Screen.tsx';
import { tabLinkClassName } from '../../shell/navLink.ts';
import { RETENTION_PATH } from '../retention/paths.ts';
import { SSO_PATH, SSO_SERVED } from '../sso/paths.ts';
import { SUBJECT_ACCESS_PATH } from '../subject-access/paths.ts';
import type { Loaded } from './useLoad.ts';

const base = [
  { to: '/settings', label: 'General' },
  { to: '/settings/look', label: 'Look' },
  { to: '/settings/wording', label: 'Wording' },
  { to: '/settings/menu', label: 'Menu' },
  { to: '/settings/fields', label: 'Your own fields' },
  { to: '/settings/purposes', label: 'Contact purposes' },
  { to: '/settings/modules', label: 'Modules' },
  { to: '/settings/currencies', label: 'Currencies' },
  { to: '/settings/approvals', label: 'Approvals' },
] as const;

/**
 * The pages of the settings section. Single sign-on shows only to those who
 * can manage it, and only once the API serves it (SSO_SERVED).
 */
export function SettingsSections() {
  const sso = useCan('platform.sso.manage') && SSO_SERVED;
  const retention = useCan('platform.retention.manage');
  const canExport = useCan('platform.subject_access.request');
  const canErase = useCan('platform.erasure.request');
  const sections = [
    ...base,
    ...(sso ? [{ to: SSO_PATH, label: 'Single sign-on' }] : []),
    ...(retention ? [{ to: RETENTION_PATH, label: 'Data retention' }] : []),
    ...(canExport || canErase
      ? [{ to: SUBJECT_ACCESS_PATH, label: 'Subject access and erasure' }]
      : []),
  ];
  return (
    <nav aria-label="Settings">
      <ul role="list" className="flex flex-wrap gap-x-6 border-b border-divider">
        {sections.map((section) => (
          <li key={section.to}>
            <Link to={section.to} className={tabLinkClassName}>
              {section.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  const allowed = useCan('platform.settings.manage');
  if (!allowed) {
    return (
      <div className="flex flex-col gap-stack">
        <PageHeading>Settings</PageHeading>
        <EmptyState title="You cannot change this funder's settings">
          <AccessAdvice>
            Ask an administrator at your funder to change them, or to give you access.
          </AccessAdvice>
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="flex max-w-3xl flex-col gap-stack">
      <PageHeading>{title}</PageHeading>
      <SettingsSections />
      {children}
    </div>
  );
}

/** The frame of every settings page: the member's screen, the title, and the pages of the section. */
export function SettingsFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Screen kind="member">
      <Frame title={title}>{children}</Frame>
    </Screen>
  );
}

/** A settings card: one thing to change, with its own heading and save button. */
export function SettingsCard({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-lg border border-divider bg-surface p-gutter shadow-(--shadow-raised) sm:p-6"
    >
      <h2 id={titleId} className="text-lg font-semibold tracking-tight text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Shows what a read of the API gave: the loading state, a way to try again, or the page once it is ready. */
export function WhenLoaded<T>({
  state,
  label,
  retry,
  children,
}: {
  state: Loaded<T>;
  label: string;
  retry: () => void;
  children: (value: T) => ReactNode;
}) {
  if (state.status === 'loading')
    return <LoadingState label={label} className="rounded-lg bg-surface" />;
  if (state.status === 'failed') {
    return (
      <EmptyState
        title="We could not load this page"
        action={<Button onClick={retry}>Try again</Button>}
      >
        <p>{state.message}</p>
      </EmptyState>
    );
  }
  return children(state.value);
}
