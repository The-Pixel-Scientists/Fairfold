// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The figures a grantee reports against the indicators its funder set for
// its grant, once the award is released: each indicator with its targets,
// the figures sent for it and what the funder made of them, and a form to
// send another. A figure the funder asked about can be changed and sent
// again; an accepted one stays as it is. Evidence files go with a figure:
// a file's name is shown as text and travels only in the upload's
// File-Name header, never in an address.

import { ProblemError, apiBasePath, upload } from '@pixel-scientists/domain/api';
import { getApplication } from '@pixel-scientists/grants/contracts';
import type { Application } from '@pixel-scientists/grants/contracts';
import {
  addFigureEvidence,
  changeFigure,
  downloadFigureEvidence,
  getApplicantFigures,
  MAX_FIGURE_EVIDENCE,
  removeFigureEvidence,
  reportFigure,
  withdrawFigure,
} from '@pixel-scientists/impact/contracts';
import type {
  ApplicantFigures,
  ReportableIndicator,
  ReportedFigure,
} from '@pixel-scientists/impact/contracts';
import {
  figureLabel,
  figureText,
  formatFigure,
  parseFigure,
} from '@pixel-scientists/impact/contracts';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Textarea,
  buttonLook,
  useParams,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useId, useState } from 'react';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { applicationPath } from '../paths.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { loadingApplication, nameOf, noApplication, placeOf } from './views.tsx';

interface Loaded {
  application: Application;
  figures: ApplicantFigures;
}

type Problem = { fieldId: string; message: string };

const dates = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A period as people read it: "1 April 2027 to 30 September 2027". */
export const periodWords = ({
  periodStart,
  periodEnd,
}: {
  periodStart: string;
  periodEnd: string;
}) =>
  `${dates.format(new Date(`${periodStart}T00:00:00Z`))} to ${dates.format(new Date(`${periodEnd}T00:00:00Z`))}`;

const stateWords = {
  submitted: 'Sent to the funder',
  queried: 'The funder has a question',
  accepted: 'Accepted',
} as const;

const failed = (error: unknown, fallback: string) =>
  error instanceof ProblemError ? error.detail : fallback;

const notSent = 'Your figure was not sent. Check your connection and try again.';

/** Where one of a figure's files downloads from, made from ids alone. */
const evidenceHref = (applicationId: string, figureId: string, fileId: string) =>
  `${apiBasePath}${downloadFigureEvidence.path
    .replace(':applicationId', encodeURIComponent(applicationId))
    .replace(':figureId', encodeURIComponent(figureId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

/** The figure and note boxes, for a new figure or a changed one. */
function FigureBoxes({
  idPrefix,
  indicator,
  value,
  note,
  setValue,
  setNote,
  errorFor,
}: {
  idPrefix: string;
  indicator: ReportableIndicator;
  value: string;
  note: string;
  setValue: (value: string) => void;
  setNote: (note: string) => void;
  errorFor: (fieldId: string) => string | undefined;
}) {
  return (
    <>
      <FormField
        id={`${idPrefix}-value`}
        label={figureLabel(`Figure for ${indicator.name}`, indicator)}
        error={errorFor(`${idPrefix}-value`)}
        className="w-56"
      >
        <Input
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(event) => {
            setValue(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id={`${idPrefix}-note`}
        label="Note"
        optional
        hint="How you counted it. Do not name anyone."
        error={errorFor(`${idPrefix}-note`)}
      >
        <Textarea
          rows={3}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
    </>
  );
}

/** One figure sent, with what the funder made of it, its files and, until accepted, a way to change it. */
function SentFigure({
  applicationId,
  indicator,
  figure,
  closed,
  onChanged,
  onGone,
}: {
  applicationId: string;
  indicator: ReportableIndicator;
  figure: ReportedFigure;
  closed: boolean;
  onChanged: (figure: ReportedFigure) => void;
  onGone: () => void;
}) {
  const prefix = `figure-${figure.id}`;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(figureText(indicator, figure.value));
  const [note, setNote] = useState(figure.note);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [attempt, setAttempt] = useState(0);
  const opened = useOpened(figure);
  const [pending, setPending] = useState(false);
  const [fileProblem, setFileProblem] = useState('');
  const fileId = useId();
  const open = figure.state !== 'accepted' && !closed;
  const params = { applicationId, figureId: figure.id };

  const show = (found: Problem[]) => {
    setProblems(found);
    setAttempt((count) => count + 1);
  };

  async function send() {
    if (pending) return;
    const parsed = parseFigure(indicator, value);
    if ('problem' in parsed) {
      show([{ fieldId: `${prefix}-value`, message: parsed.problem }]);
      return;
    }
    setPending(true);
    try {
      onChanged(
        await opened((options) =>
          callApi(changeFigure, { params, body: { value: parsed.value, note } }, options),
        ),
      );
      setProblems([]);
      setEditing(false);
    } catch (error) {
      show([{ fieldId: `${prefix}-value`, message: failed(error, notSent) }]);
    } finally {
      setPending(false);
    }
  }

  async function withdraw() {
    if (pending) return;
    setPending(true);
    try {
      await callApi(withdrawFigure, { params });
      onGone();
    } catch (error) {
      show([{ fieldId: `${prefix}-value`, message: failed(error, notSent) }]);
      setPending(false);
    }
  }

  async function addFile(file: File) {
    setFileProblem('');
    setPending(true);
    try {
      const added = await upload(addFigureEvidence, { params }, file);
      onChanged({ ...figure, evidence: [...figure.evidence, added] });
    } catch (error) {
      setFileProblem(failed(error, 'The file was not added. Check your connection and try again.'));
    } finally {
      setPending(false);
    }
  }

  async function removeFile(id: string) {
    setFileProblem('');
    try {
      await callApi(removeFigureEvidence, { params: { ...params, fileId: id } });
      onChanged({ ...figure, evidence: figure.evidence.filter((file) => file.id !== id) });
    } catch (error) {
      setFileProblem(
        failed(error, 'The file was not removed. Check your connection and try again.'),
      );
    }
  }

  const errorFor = (fieldId: string) =>
    problems.find((problem) => problem.fieldId === fieldId)?.message;

  return (
    <li className="flex flex-col gap-3 border-t border-divider pt-4">
      <h3 className="text-body font-semibold text-ink">{periodWords(figure)}</h3>
      <p className="text-body text-ink">
        {formatFigure(indicator, figure.value)}. {stateWords[figure.state]}.
        {figure.report !== null && ` From your progress report, ${figure.report}.`}
      </p>
      {figure.note !== '' && (
        <p className="max-w-prose whitespace-pre-line text-body text-muted">{figure.note}</p>
      )}
      {figure.question !== '' && figure.state === 'queried' && (
        <div className="max-w-prose rounded border border-divider bg-sunken p-3">
          <p className="text-body font-medium text-ink">The funder asks</p>
          <p className="whitespace-pre-line text-body text-ink">{figure.question}</p>
        </div>
      )}
      {figure.evidence.length > 0 && (
        <ul role="list" className="flex flex-col gap-2">
          {figure.evidence.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center gap-3">
              <a
                className="text-body text-ink underline decoration-current/45 underline-offset-[0.22em]"
                href={evidenceHref(applicationId, figure.id, file.id)}
              >
                {file.name}
              </a>
              {open && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    void removeFile(file.id);
                  }}
                >
                  Remove <span className="sr-only">{file.name}</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && figure.evidence.length < MAX_FIGURE_EVIDENCE && (
        <div className="flex flex-col gap-1">
          <label htmlFor={fileId} className="text-body font-medium text-ink">
            Add a file as evidence <span className="sr-only">{periodWords(figure)}</span>
          </label>
          <Input
            id={fileId}
            type="file"
            disabled={pending}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file !== undefined) void addFile(file);
            }}
          />
        </div>
      )}
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {fileProblem}
      </p>
      {open &&
        (editing ? (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <ErrorSummary key={attempt} errors={problems} />
            <FigureBoxes
              idPrefix={prefix}
              indicator={indicator}
              value={value}
              note={note}
              setValue={setValue}
              setNote={setNote}
              errorFor={errorFor}
            />
            <div className="flex flex-wrap gap-3">
              <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
                Send it again
              </Button>
              <Button
                onClick={() => {
                  setEditing(false);
                  setProblems([]);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-3">
            <ErrorSummary key={attempt} errors={problems} />
            <Button
              onClick={() => {
                setEditing(true);
              }}
            >
              Change <span className="sr-only">the figure for {periodWords(figure)}</span>
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                void withdraw();
              }}
            >
              Withdraw <span className="sr-only">the figure for {periodWords(figure)}</span>
            </Button>
          </div>
        ))}
    </li>
  );
}

/** The form for a new figure against one indicator. */
function NewFigure({
  applicationId,
  indicator,
  onSent,
}: {
  applicationId: string;
  indicator: ReportableIndicator;
  onSent: (figure: ReportedFigure) => void;
}) {
  const prefix = `new-${indicator.id}`;
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [problems, setProblems] = useState<Problem[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);

  async function send() {
    if (pending) return;
    const found: Problem[] = [];
    if (periodStart === '') {
      found.push({ fieldId: `${prefix}-start`, message: 'Enter the date the period starts.' });
    }
    if (periodEnd === '') {
      found.push({ fieldId: `${prefix}-end`, message: 'Enter the date the period ends.' });
    } else if (periodStart !== '' && periodEnd < periodStart) {
      found.push({
        fieldId: `${prefix}-end`,
        message: 'Enter an end date the same as or after the start date.',
      });
    }
    const parsed = parseFigure(indicator, value);
    if ('problem' in parsed) found.push({ fieldId: `${prefix}-value`, message: parsed.problem });
    if (found.length > 0 || 'problem' in parsed) {
      setProblems(found);
      setAttempt((count) => count + 1);
      return;
    }
    setPending(true);
    try {
      onSent(
        await callApi(reportFigure, {
          params: { applicationId },
          body: {
            frameworkId: indicator.frameworkId,
            indicatorId: indicator.id,
            periodStart,
            periodEnd,
            value: parsed.value,
            note,
          },
        }),
      );
      setPeriodStart('');
      setPeriodEnd('');
      setValue('');
      setNote('');
      setProblems([]);
    } catch (error) {
      const about = (name: string) =>
        error instanceof ProblemError && error.errors.some(({ field }) => field === `body.${name}`);
      const box = about('periodStart') ? 'start' : about('periodEnd') ? 'end' : 'value';
      setProblems([{ fieldId: `${prefix}-${box}`, message: failed(error, notSent) }]);
      setAttempt((count) => count + 1);
    } finally {
      setPending(false);
    }
  }

  const errorFor = (fieldId: string) =>
    problems.find((problem) => problem.fieldId === fieldId)?.message;

  return (
    <form
      noValidate
      aria-label={`Report a figure for ${indicator.name}`}
      className="flex flex-col gap-4 border-t border-divider pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <h3 className="text-body font-semibold text-ink">Report a figure</h3>
      <ErrorSummary key={attempt} errors={problems} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={`${prefix}-start`} label="Period starts" error={errorFor(`${prefix}-start`)}>
          <Input
            type="date"
            value={periodStart}
            onChange={(event) => {
              setPeriodStart(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField id={`${prefix}-end`} label="Period ends" error={errorFor(`${prefix}-end`)}>
          <Input
            type="date"
            value={periodEnd}
            onChange={(event) => {
              setPeriodEnd(event.currentTarget.value);
            }}
          />
        </FormField>
      </div>
      <FigureBoxes
        idPrefix={prefix}
        indicator={indicator}
        value={value}
        note={note}
        setValue={setValue}
        setNote={setNote}
        errorFor={errorFor}
      />
      <div>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          Send <span className="sr-only">the figure for {indicator.name}</span>
        </Button>
      </div>
    </form>
  );
}

function Figures({ application, figures: first }: Loaded) {
  const [figures, setFigures] = useState(first.figures);
  const [notice, setNotice] = useState('');
  const { indicators, closed } = first;

  const replace = (changed: ReportedFigure) => {
    setFigures((current) => current.map((item) => (item.id === changed.id ? changed : item)));
  };

  return (
    <>
      <p role="status" className="text-body font-medium text-ink empty:hidden">
        {notice}
      </p>
      {indicators.length === 0 ? (
        <Block title="Nothing to report yet">
          <p className="max-w-prose text-body text-ink">
            The funder has set no figures to report for this grant.
          </p>
        </Block>
      ) : (
        indicators.map((indicator) => {
          const sent = figures.filter((item) => item.indicatorId === indicator.id);
          return (
            <Block key={indicator.id} title={indicator.name}>
              <p className="max-w-prose text-body text-muted">
                Part of {indicator.outcome}.{' '}
                {indicator.targets
                  .map(
                    (target) =>
                      `Target ${formatFigure(indicator, target.value)}, ${periodWords(target)}.`,
                  )
                  .join(' ')}
              </p>
              {sent.length > 0 && (
                <ol role="list" className="flex flex-col gap-4">
                  {sent.map((item) => (
                    <SentFigure
                      key={item.id}
                      applicationId={application.id}
                      indicator={indicator}
                      figure={item}
                      closed={closed}
                      onChanged={(changed) => {
                        replace(changed);
                        setNotice(
                          changed.state === 'submitted' && item.state === 'queried'
                            ? 'Your figure is sent again. The funder will check it.'
                            : '',
                        );
                      }}
                      onGone={() => {
                        setFigures((current) => current.filter(({ id }) => id !== item.id));
                        setNotice('Your figure is withdrawn.');
                      }}
                    />
                  ))}
                </ol>
              )}
              {closed ? (
                <p className="max-w-prose text-body text-ink">
                  This grant is closed, so it takes no more figures.
                </p>
              ) : indicator.targets.length === 0 ? (
                <p className="max-w-prose text-body text-muted">
                  Your progress reports ask for this figure when it is needed.
                </p>
              ) : (
                <NewFigure
                  applicationId={application.id}
                  indicator={indicator}
                  onSent={(sent) => {
                    setFigures((current) => [sent, ...current]);
                    setNotice('Your figure is sent. The funder will check it.');
                  }}
                />
              )}
            </Block>
          );
        })
      )}
      <div>
        <Link to={applicationPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
          Back to your application
        </Link>
      </div>
    </>
  );
}

function view(loaded: Loaded): View {
  return {
    heading: {
      title: 'Your figures',
      ...placeOf(loaded.application, 'Your figures'),
      intro: (
        <p>
          What {loaded.application.organisation.name} has achieved against the figures the funder
          set for its grant from {nameOf(loaded.application)}. The funder checks each figure, and
          may ask you about it.
        </p>
      ),
    },
    body: <Figures {...loaded} />,
  };
}

function GrantFigures() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, figures] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(getApplicantFigures, { params }),
    ]);
    return { application, figures };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Your figures' }}
      missing={noApplication}
      view={view}
    />
  );
}

/** A grantee's figures against its indicators: `/applications/:applicationId/figures`. */
export default function FiguresPage() {
  return (
    <ApplyScreen>
      <GrantFigures />
    </ApplyScreen>
  );
}
