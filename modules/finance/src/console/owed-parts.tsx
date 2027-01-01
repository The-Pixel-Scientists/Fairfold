// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the pages about money owed, and about the accounts package, share.

import {
  AccessAdvice,
  EmptyState,
  Link,
  Notice,
  PageHeading,
  PermittedLink,
  buttonClassName,
  useCan,
  useParams,
} from '@pixel-scientists/ui';
import type { ButtonVariant, NoticeTone } from '@pixel-scientists/ui';
import { ProblemError } from '@pixel-scientists/domain/api';
import type { ReactNode } from 'react';

import { payeePath } from './paths.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

/** What CurrencyInput gives for an amount it could read, in minor units, or null for anything else. */
export const minorOf = (answer: unknown): number | null =>
  typeof answer === 'object' && answer !== null && 'amountMinor' in answer
    ? Number(answer.amountMinor)
    : null;

/** Refuses the form with one message beside one field. */
export function refuse(field: string, message: string): never {
  throw new ProblemError(400, message, { errors: [{ field, message }] });
}

/** A page of Payments, for someone who may see it. Anyone else is told so, under the page's own title. */
export function PaymentsScreen({
  title,
  permission = 'finance.payments.read',
  children,
}: {
  title: string;
  permission?: string;
  children: ReactNode;
}) {
  const allowed = useCan(permission);
  return (
    <div className="flex flex-col gap-stack">
      {allowed ? (
        children
      ) : (
        <>
          <PageHeading>{title}</PageHeading>
          <EmptyState title="You cannot see this page">
            <AccessAdvice>Ask an administrator at your organisation if you need it.</AccessAdvice>
          </EmptyState>
        </>
      )}
    </div>
  );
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

/** The tools a record can come from, by where their pages are, with the permission that opens them. */
const sources = {
  '/grants/': 'grants.applications.read',
  '/fundraising/': 'fundraising.records.read',
  '/activities/': 'dca.records.read',
};

/** A link to what a record came from, such as a grant or a gift. Who sends payments cannot always open it. */
export function SourceLink({ to, children }: { to: string; children: ReactNode }) {
  const [, permission] = Object.entries(sources).find(([path]) => to.startsWith(path)) ?? [];
  if (permission === undefined) return <Link to={to}>{children}</Link>;
  return (
    <PermittedLink permission={permission} to={to}>
      {children}
    </PermittedLink>
  );
}

/** For a value there is none of. A screen reader hears the words, not a dash. */
export function None({ words = 'None' }: { words?: string }) {
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">{words}</span>
    </>
  );
}

/** A payee's name, which opens their record for a member who may read payees. */
export function PayeeLink({
  partyId,
  className,
  children,
}: {
  partyId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <PermittedLink
      permission="finance.payees.read"
      to={payeePath(partyId)}
      {...(className !== undefined && { className })}
    >
      {children}
    </PermittedLink>
  );
}

export interface Step {
  key: string;
  tone: NoticeTone;
  title: string;
  detail: string;
  to: string;
  link: string;
}

/** What someone should look at, the most pressing first. Nothing when there is nothing. */
export function StepList({ steps }: { steps: readonly Step[] }) {
  if (steps.length === 0) return null;
  return (
    <section aria-labelledby="steps" className="flex flex-col gap-3">
      <h2 id="steps" className="text-lg font-semibold tracking-tight text-ink">
        What needs doing
      </h2>
      <ul className="flex flex-col gap-2">
        {steps.map((step) => (
          <li key={step.key}>
            <Notice
              tone={step.tone}
              title={step.title}
              action={
                // "See which" twice in a list of links says nothing, so the link carries its notice's title.
                <Link to={step.to}>
                  {step.link}
                  <span className="sr-only">: {step.title}</span>
                </Link>
              }
            >
              {step.detail}
            </Notice>
          </li>
        ))}
      </ul>
    </section>
  );
}
