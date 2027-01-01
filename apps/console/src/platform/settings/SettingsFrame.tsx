// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Permission } from '@pixel-scientists/domain/platform';
import {
  AccessAdvice,
  Button,
  EmptyState,
  Link,
  LoadingState,
  PageHeading,
  cx,
  useCan,
} from '@pixel-scientists/ui';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

import { Screen } from '../../auth/Screen.tsx';
import { sideLinkClassName } from '../../shell/navLink.ts';
import { IMPORTS_PATH } from '../imports/paths.ts';
import { RETENTION_PATH } from '../retention/paths.ts';
import { SSO_PATH, SSO_SERVED } from '../sso/paths.ts';
import { SUBJECT_ACCESS_PATH } from '../subject-access/paths.ts';
import type { Loaded } from './useLoad.ts';

const CURRENCIES = { to: '/settings/currencies', label: 'Currencies' } as const;

/** The pages that change the organisation's settings, for whoever may. */
const base = [
  { to: '/settings', label: 'General' },
  { to: '/settings/look', label: 'Look' },
  { to: '/settings/wording', label: 'Wording' },
  { to: '/settings/menu', label: 'Menu' },
  { to: '/settings/fields', label: 'Your own fields' },
  { to: '/settings/purposes', label: 'Contact purposes' },
  { to: '/settings/modules', label: 'Modules' },
  { to: '/settings/websites', label: 'Websites' },
  CURRENCIES,
  { to: '/settings/approvals', label: 'Approvals' },
] as const;

/**
 * The pages of the settings section, each to those who may open it: somebody
 * who only records exchange rates has Currencies (#1189). Single sign-on shows only to those who
 * can manage it, and only once the API serves it (SSO_SERVED).
 */
function SettingsSections() {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const settings = useCan('platform.settings.manage');
  const rates = useCan('platform.rates.manage');
  const sso = useCan('platform.sso.manage') && SSO_SERVED;
  const retention = useCan('platform.retention.manage');
  const canExport = useCan('platform.subject_access.request');
  const imports = useCan('platform.imports.use');
  const canErase = useCan('platform.erasure.request');
  const sections = [
    ...(settings ? base : rates ? [CURRENCIES] : []),
    ...(imports ? [{ to: IMPORTS_PATH, label: 'Bring data in' }] : []),
    ...(sso ? [{ to: SSO_PATH, label: 'Single sign-on' }] : []),
    ...(retention ? [{ to: RETENTION_PATH, label: 'Data retention' }] : []),
    ...(canExport || canErase
      ? [{ to: SUBJECT_ACCESS_PATH, label: 'Subject access and erasure' }]
      : []),
  ];
  return (
    <div>
      <Button
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setOpen((shown) => !shown);
        }}
        className="@4xl:hidden"
      >
        All settings
      </Button>
      <nav
        id={listId}
        aria-label="Settings"
        className={cx('@max-4xl:mt-3 @4xl:block', !open && 'hidden')}
      >
        <ul
          role="list"
          className="flex flex-col gap-0.5 @max-4xl:rounded-lg @max-4xl:border @max-4xl:border-divider @max-4xl:p-2"
        >
          {sections.map((section) => (
            <li key={section.to}>
              <Link
                to={section.to}
                section={section.to !== '/settings'}
                className={sideLinkClassName}
              >
                {section.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

/**
 * A settings page beside the list of all of them. Where there is no room for
 * both, the list folds away behind a button above the page.
 */
export function SettingsLayout({
  wide = false,
  children,
}: {
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="@container">
      <div className="grid gap-x-10 gap-y-stack @4xl:grid-cols-[12rem_minmax(0,1fr)] @4xl:items-start">
        <SettingsSections />
        <div className={cx('flex min-w-0 flex-col gap-stack', wide ? 'max-w-4xl' : 'max-w-3xl')}>
          {children}
        </div>
      </div>
    </div>
  );
}

interface FrameProps {
  title: string;
  /** Another permission that opens the page, for one with a part its holders may change. */
  or?: Permission;
  children: ReactNode;
}

function Frame({ title, or = 'platform.settings.manage', children }: FrameProps) {
  const settings = useCan('platform.settings.manage');
  const other = useCan(or);
  if (!settings && !other) {
    return (
      <div className="flex flex-col gap-stack">
        <PageHeading>Settings</PageHeading>
        <EmptyState title="You cannot change these settings">
          <AccessAdvice>
            Ask an administrator at your organisation to change them, or to give you access.
          </AccessAdvice>
        </EmptyState>
      </div>
    );
  }
  return (
    <SettingsLayout>
      <PageHeading>{title}</PageHeading>
      {children}
    </SettingsLayout>
  );
}

/** The frame of every settings page: the member's screen, the title, and the pages of the section. */
export function SettingsFrame(props: FrameProps) {
  return (
    <Screen kind="member">
      <Frame {...props} />
    </Screen>
  );
}

/** A settings card: one thing to change, with its own heading and save button. */
export function SettingsCard({
  title,
  level: Heading = 'h2',
  id,
  children,
}: {
  title: string;
  /** `h3` for a card in a group with a heading of its own. */
  level?: 'h2' | 'h3';
  /** The heading's id, for a link that jumps to the card. */
  id?: string;
  children: ReactNode;
}) {
  const ownId = useId();
  const titleId = id ?? ownId;
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-lg border border-divider bg-surface p-gutter shadow-(--shadow-raised) sm:p-6"
    >
      <Heading id={titleId} className="scroll-mt-4 text-lg font-semibold tracking-tight text-ink">
        {title}
      </Heading>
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
