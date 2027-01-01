// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  AccessAdvice,
  Button,
  buttonClassName,
  Dialog,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  Link,
  PageHeading,
  SectionTabs,
  Select,
  Tag,
  Textarea,
  useCan,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import type { ButtonVariant, UseSubmit } from '@pixel-scientists/ui';
import { useId, useState } from 'react';
import type { HTMLInputTypeAttribute, ReactNode } from 'react';

import type { CaseSummary } from '../contracts/index.ts';
import {
  ALL_CASES_PATH,
  ASSESSMENTS_PATH,
  CASE_SETTINGS_PATH,
  CASES_PATH,
  FIGURES_PATH,
  LOOK_UP_PATH,
  SERVICES_PATH,
} from './paths.ts';
import { flagWords, stateWords } from './words.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export const useParam = (name: string): string => useParams()[name] ?? '';

const advice = {
  'cases.cases.read':
    'Ask an administrator at your organisation to give you a role that works on cases.',
  'cases.cases.write':
    'Ask an administrator at your organisation to give you a role that works on cases.',
  'cases.cases.allocate':
    'Ask whoever manages cases at your organisation. Only they can read a whole case to make a copy of it.',
  'cases.records.restrict':
    'Only a safeguarding lead can ask whether a restricted case exists. Ask yours if you are worried about someone.',
  'cases.figures.read': 'Ask an administrator at your organisation to let you see case figures.',
  'cases.settings.manage':
    'Ask an administrator at your organisation to let you look after Case Management.',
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
export function CaseSections() {
  const read = useCan('cases.cases.read');
  const lookUp = useCan('cases.records.restrict');
  const figures = useCan('cases.figures.read');
  const settings = useCan('cases.settings.manage');
  const sections = [
    ...(read
      ? [
          { to: CASES_PATH, label: 'Overview' },
          { to: ALL_CASES_PATH, label: 'All cases' },
        ]
      : []),
    ...(lookUp ? [{ to: LOOK_UP_PATH, label: 'Restricted cases' }] : []),
    ...(figures ? [{ to: FIGURES_PATH, label: 'Figures' }] : []),
    ...(settings
      ? [
          { to: SERVICES_PATH, label: 'Services' },
          { to: ASSESSMENTS_PATH, label: 'Assessments' },
          { to: CASE_SETTINGS_PATH, label: 'Lists' },
        ]
      : []),
  ];
  return <SectionTabs label="Case Management sections" sections={sections} />;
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

/** A heading over a table or list, so heading navigation finds it, with an action for the whole section beside it. */
export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="text-lg font-semibold tracking-tight text-ink">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** For a value a row does not have. A screen reader hears `said`, not a dash. */
export function None({ said = 'None' }: { said?: string }) {
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">{said}</span>
    </>
  );
}

/** A name, or what stands in for one that has gone. */
export const nameOf = (person: { name: string | null } | null): string =>
  person?.name ?? 'A former member';

/** Where a case has got to, with anything about it that someone should see first. */
export function CaseTags({ row }: { row: CaseSummary }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Tag tone={stateWords[row.state].tone}>{stateWords[row.state].label}</Tag>
      {row.flag !== null && row.flag !== 'note' && (
        <Tag tone={flagWords[row.flag].tone}>{flagWords[row.flag].label}</Tag>
      )}
      {row.late && <Tag tone="warning">Late</Tag>}
      {row.restricted && <Tag>Restricted</Tag>}
      {row.erased && <Tag>Erased</Tag>}
    </span>
  );
}

/**
 * A dialog around a form. Problems with a field go in the error summary and
 * beside the field; without fields (a confirmation) the problem is said
 * under the question. Focus goes to the problem.
 */
export function FormDialog({
  title,
  description,
  submit,
  tone = 'primary',
  form,
  paused = false,
  onClose,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** What the button does, such as "Save note". */
  submit: string;
  tone?: 'primary' | 'danger';
  form: UseSubmit;
  /** Steps aside, with what was typed kept, while the person confirms it is them. */
  paused?: boolean;
  onClose: () => void;
  children?: ReactNode;
}) {
  const formId = useId();
  return (
    <Dialog
      open={!paused}
      wide
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      {...(description === undefined ? {} : { description })}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            form={formId}
            variant={tone}
            aria-disabled={form.pending || undefined}
          >
            {submit}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        {children === undefined ? (
          form.errors[0] && (
            <p role="alert" className="text-body font-medium text-danger">
              {form.errors[0].message}
            </p>
          )
        ) : (
          <ErrorSummary key={form.attempt} errors={form.errors} />
        )}
        {children}
      </form>
    </Dialog>
  );
}

/** Asks before something that cannot be taken back. `action` does it; the page closes the dialog and reloads. */
export function ConfirmDialog({
  title,
  description,
  submit,
  tone = 'danger',
  action,
  onClose,
}: {
  title: string;
  description: ReactNode;
  submit: string;
  tone?: 'primary' | 'danger';
  action: () => Promise<void>;
  onClose: () => void;
}) {
  const form = useSubmit([], action);
  return (
    <FormDialog
      title={title}
      description={description}
      submit={submit}
      tone={tone}
      form={form}
      onClose={onClose}
    />
  );
}

/** A small button for one thing in a list. Its name says what it acts on, so a screen reader reads it alone. */
export function RowButton({
  label,
  target,
  removes = false,
  onClick,
}: {
  label: string;
  target: string;
  /** It opens a question about taking something away for good. */
  removes?: boolean;
  onClick: () => void;
}) {
  return (
    <Button variant={removes ? 'dangerOutline' : 'secondary'} onClick={onClick}>
      {label} <span className="sr-only">{target}</span>
    </Button>
  );
}

interface Box {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string | undefined;
  optional?: boolean;
}

const fieldProps = ({ id, label, hint, error, optional }: Box) => ({
  id,
  label,
  error,
  ...(hint === undefined ? {} : { hint }),
  ...(optional === undefined ? {} : { optional }),
});

/** One line of text, a date or a number. */
export function TextBox({
  type,
  inputMode,
  min,
  max,
  ...box
}: Box & {
  type?: HTMLInputTypeAttribute;
  inputMode?: 'numeric' | 'tel' | 'email';
  min?: string;
  max?: string;
}) {
  return (
    <FormField {...fieldProps(box)}>
      <Input
        value={box.value}
        autoComplete="off"
        {...(type === undefined ? {} : { type })}
        {...(inputMode === undefined ? {} : { inputMode })}
        {...(min === undefined ? {} : { min })}
        {...(max === undefined ? {} : { max })}
        onChange={(event) => {
          box.onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

/** Text that may run to several lines. */
export function LongBox({ rows = 4, ...box }: Box & { rows?: number }) {
  return (
    <FormField {...fieldProps(box)}>
      <Textarea
        rows={rows}
        value={box.value}
        onChange={(event) => {
          box.onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

/** One of a list. `none` is the first choice, for a filter or a question that starts unanswered. */
export function SelectBox({
  options,
  none,
  ...box
}: Box & { options: readonly { value: string; label: string }[]; none?: string }) {
  return (
    <FormField {...fieldProps(box)}>
      <Select
        value={box.value}
        onChange={(event) => {
          box.onChange(event.currentTarget.value);
        }}
      >
        {none !== undefined && <option value="">{none}</option>}
        {options.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

/** What a list has read so far, a page at a time. Give the list a new `key` when its filters change. */
export function useMore<Row>(
  first: { rows: readonly Row[]; next: string | null },
  read: (cursor: string) => Promise<{ rows: readonly Row[]; next: string | null }>,
  label = 'Show more',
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
              {loading ? 'Loading more' : label}
            </Button>
          </div>
        )}
      </>
    ),
  };
}
