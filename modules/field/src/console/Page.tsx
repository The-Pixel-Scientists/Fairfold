// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  Button,
  buttonClassName,
  EmptyState,
  Link,
  PageHeading,
  SectionTabs,
  useCan,
  useParams,
} from '@pixel-scientists/ui';
import type { ButtonVariant } from '@pixel-scientists/ui';
import { ProblemError } from '@pixel-scientists/domain/api';
import { useState } from 'react';
import type { ReactNode } from 'react';

import type { FieldAnswer, FieldDefinition } from '../contracts/index.ts';
import { DEVICES_PATH, FIELD_PATH, FIELD_SETTINGS_PATH, SENDS_PATH } from './paths.ts';
import { formatDay } from './words.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export const useParam = (name: string): string => useParams()[name] ?? '';

const advice = {
  'field.work.use': 'Ask an administrator at your organisation to give you access to Field App.',
  'field.settings.manage':
    'Ask an administrator at your organisation to let you look after phones and their rules.',
} as const;

/** The page for someone who holds `permission`. Anyone else is told so, under the page's own title. */
export function Gate({
  permission,
  title,
  children,
}: {
  permission: keyof typeof advice;
  title: string;
  children: ReactNode;
}) {
  if (useCan(permission)) return <div className="flex flex-col gap-stack">{children}</div>;
  return (
    <div className="flex flex-col gap-stack">
      <PageHeading>{title}</PageHeading>
      <EmptyState title="You cannot see this page">
        <AccessAdvice>{advice[permission]}</AccessAdvice>
      </EmptyState>
    </div>
  );
}

/** The way between the tool's own pages, under the title of each: those this person may open. */
export function FieldSections() {
  const use = useCan('field.work.use');
  const manage = useCan('field.settings.manage');
  const sections = [
    ...(use
      ? [
          { to: FIELD_PATH, label: 'Overview' },
          { to: SENDS_PATH, label: 'Everything sent' },
        ]
      : []),
    ...(manage
      ? [
          { to: DEVICES_PATH, label: 'Phones' },
          { to: FIELD_SETTINGS_PATH, label: 'Settings' },
        ]
      : []),
  ];
  return <SectionTabs label="Field App sections" sections={sections} />;
}

/** A link that looks like a button, for going to another page. */
export function LinkButton({
  to,
  variant = 'secondary',
  children,
}: {
  to: string;
  variant?: ButtonVariant;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={buttonClassName(variant)}>
      {children}
    </Link>
  );
}

/** An answer as its question means it: a choice by its label, a date in words. */
export function AnswerText({ field, answer }: { field: FieldDefinition; answer: FieldAnswer }) {
  const text = typeof answer === 'string' ? answer : answer.join('\n');
  if (text === '') return <span className="text-muted">No answer</span>;
  const shown =
    field.kind === 'choice'
      ? (field.options.find(({ value }) => value === text)?.label ?? text)
      : field.kind === 'date'
        ? formatDay(text)
        : text;
  return <span className="wrap-break-word whitespace-pre-line">{shown}</span>;
}

/** What a list has read so far, a page at a time. Give the list a new `key` when its filters change. */
export function useMore<Row>(
  first: { rows: readonly Row[]; next: string | null },
  read: (cursor: string) => Promise<{ rows: readonly Row[]; next: string | null }>,
) {
  const [page, setPage] = useState(first);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const more = async () => {
    if (page.next === null || loading) return;
    setLoading(true);
    setProblem(null);
    try {
      const older = await read(page.next);
      setPage((now) => ({ rows: [...now.rows, ...older.rows], next: older.next }));
    } catch (error) {
      setProblem(
        error instanceof ProblemError ? error.detail : 'We could not load more. Try again.',
      );
    } finally {
      setLoading(false);
    }
  };
  return {
    rows: page.rows,
    pager: (
      <>
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
        {page.next !== null && (
          <div>
            <Button
              aria-disabled={loading || undefined}
              onClick={() => {
                void more();
              }}
            >
              {loading ? 'Loading more' : 'Show older ones'}
            </Button>
          </div>
        )}
      </>
    ),
    all: page.next === null,
  };
}
