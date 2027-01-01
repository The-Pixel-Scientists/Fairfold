// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  EmptyState,
  ErrorSummary,
  FormField,
  Panel,
  RecordHistory,
  SaidNotice,
  Select,
  Tag,
  WhenLoaded,
  useCan,
  useLoad,
  useSubmit,
  useTenantDay,
} from '@pixel-scientists/ui';
import { AddFile, useOpened } from '@pixel-scientists/ui/tool';
import { MAX_FILES_PER_FIELD, type FileView } from '@pixel-scientists/domain/files';
import { useCallback, useMemo, useState } from 'react';

import { answerConcerns, getChecklistResponseHistory } from '../../contracts/index.ts';
import type { ChecklistResponse } from '../../contracts/index.ts';
import {
  checklistFileHref,
  loadApplicationChecklists,
  loadResponse,
  saveResponse,
  sendChecklistFile,
} from '../loaders.ts';
import { finishedWords, formatMoment } from '../words.ts';
import { AnswerField } from './AnswerField.tsx';
import { initial, toBody } from './answers.ts';
import type { Held, Values } from './answers.ts';

const FILE_HINT = `A PDF, Word or OpenDocument file, a spreadsheet, or a JPEG or PNG image, up to 10 MB. Up to ${String(MAX_FILES_PER_FIELD)} files.`;

const fieldOf = (id: string, kind: 'value' | 'fileIds') => `answers.${id}.${kind}`;

function Answers({ applicationId, first }: { applicationId: string; first: ChecklistResponse }) {
  const [response, setResponse] = useState(first);
  const opened = useOpened(first);
  const [values, setValues] = useState<Values>(() => initial(first));
  const [saved, setSaved] = useState(false);
  const [known, setKnown] = useState<ReadonlyMap<string, FileView>>(
    () => new Map(first.files.map((file) => [file.id, file])),
  );
  const { version } = response;
  const today = useTenantDay()(new Date().toISOString());
  const stands = response.complete
    ? finishedWords(answerConcerns(version.items, response.answers, today))
    : ({ text: 'Not complete', tone: 'warning' } as const);
  const linked = new Set(response.files.map(({ id }) => id));
  const key = { applicationId, checklistId: response.checklistId };

  const fields = version.items.map(({ id, kind }) =>
    fieldOf(id, kind === 'file' ? 'fileIds' : 'value'),
  );
  const form = useSubmit(fields, async () => {
    setSaved(false);
    const next = await opened((options) =>
      saveResponse(
        { applicationId, checklistId: response.checklistId },
        toBody(response, values),
        options,
      ),
    );
    setResponse(next);
    setKnown(new Map([...known, ...next.files.map((file) => [file.id, file] as const)]));
    setValues(initial(next));
    setSaved(true);
  });

  const set = (id: string, value: Held) => {
    setSaved(false);
    setValues((current) => ({ ...current, [id]: value }));
  };

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <p className="text-muted">
        {`Answering version ${String(version.number)} of ${version.name}. A newer version does not change these questions.`}
        {response.savedAt === null
          ? ' Not saved yet.'
          : ` Saved ${formatMoment(response.savedAt)}.`}{' '}
        <Tag tone={stands.tone}>{stands.text}</Tag>
      </p>
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {version.items.map((item) => {
        const held = values[item.id];
        const text = typeof held === 'string' ? held : '';
        const hint = item.help === '' ? undefined : item.help;
        const label = item.required ? item.label : `${item.label} (optional)`;
        if (item.kind !== 'file') {
          const field = fieldOf(item.id, 'value');
          return (
            <AnswerField
              key={item.id}
              item={item}
              field={field}
              value={text}
              error={form.errorFor(field)}
              onChange={(value) => {
                set(item.id, value);
              }}
            />
          );
        }
        const field = fieldOf(item.id, 'fileIds');
        const chosen: readonly string[] =
          typeof held === 'string' || held === undefined ? [] : held;
        return (
          <fieldset
            key={item.id}
            id={field}
            className="flex flex-col gap-2"
            aria-describedby={form.errorFor(field) === undefined ? undefined : `${field}-error`}
          >
            <legend className="text-body font-medium text-ink">{label}</legend>
            {hint !== undefined && <p className="text-body text-muted">{hint}</p>}
            {form.errorFor(field) !== undefined && (
              <p id={`${field}-error`} className="text-body font-medium text-danger">
                {form.errorFor(field)}
              </p>
            )}
            {chosen.length === 0 ? (
              <p className="text-body text-muted">No files yet.</p>
            ) : (
              <ul role="list" className="flex flex-col gap-2">
                {chosen.map((fileId) => {
                  const name = known.get(fileId)?.name ?? 'A file that has been erased';
                  return (
                    <li key={fileId} className="flex flex-wrap items-center gap-3">
                      {linked.has(fileId) ? (
                        <a
                          className="text-body text-ink underline decoration-current/45 underline-offset-[0.22em]"
                          href={checklistFileHref(key, fileId)}
                        >
                          {name}
                        </a>
                      ) : (
                        <span className="text-body text-ink">{`${name} (not saved yet)`}</span>
                      )}
                      <Button
                        onClick={() => {
                          set(
                            item.id,
                            chosen.filter((other) => other !== fileId),
                          );
                        }}
                      >
                        Remove <span className="sr-only">{name}</span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            {chosen.length < MAX_FILES_PER_FIELD && (
              <AddFile
                label={`Add a file for ${item.label}`}
                hint={FILE_HINT}
                send={sendChecklistFile}
                onAdded={(file) => {
                  setKnown(new Map([...known, [file.id, file]]));
                  set(item.id, [...chosen, file.id]);
                }}
              />
            )}
          </fieldset>
        );
      })}
      <SaidNotice>{saved ? 'Answers saved.' : ''}</SaidNotice>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save answers
        </Button>
      </div>
    </form>
  );
}

function ForOne({ applicationId, checklistId }: { applicationId: string; checklistId: string }) {
  // useLoad reads again whenever its key changes identity: a fresh object on
  // every render would read, render and read again without end.
  const key = useMemo(() => ({ applicationId, checklistId }), [applicationId, checklistId]);
  const { state, retry } = useLoad(loadResponse, key);
  const history = useCallback(
    (query: RecordHistoryQuery) => call(getChecklistResponseHistory, { params: key, query }),
    [key],
  );
  return (
    <WhenLoaded state={state} label="Loading answers" retry={retry}>
      {(response) => (
        <>
          <Answers key={response.version.id} applicationId={applicationId} first={response} />
          <RecordHistory load={history} what="these answers" />
        </>
      )}
    </WhenLoaded>
  );
}

function Chooser({ applicationId }: { applicationId: string }) {
  const { state, retry } = useLoad(loadApplicationChecklists, applicationId);
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <Panel title="Due diligence checklist">
      <WhenLoaded state={state} label="Loading checklists" retry={retry}>
        {({ checklists }) => {
          const current = checklists.find((entry) => entry.checklistId === chosen) ?? checklists[0];
          if (current === undefined) {
            return (
              <EmptyState title="No checklists yet" headingLevel="h3">
                <p>Ask someone who manages checklists to create one. It then appears here.</p>
              </EmptyState>
            );
          }
          return (
            <>
              {checklists.length > 1 && (
                <FormField label="Checklist" id="checklist-choice">
                  <Select
                    value={current.checklistId}
                    onChange={(event) => {
                      setChosen(event.target.value);
                    }}
                  >
                    {checklists.map((entry) => (
                      <option key={entry.checklistId} value={entry.checklistId}>
                        {`${entry.name}${entry.complete ? ` (${finishedWords(entry.concerns).text.toLowerCase()})` : ''}`}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}
              <ForOne
                key={current.checklistId}
                applicationId={applicationId}
                checklistId={current.checklistId}
              />
            </>
          );
        }}
      </WhenLoaded>
    </Panel>
  );
}

/** An application's answers to its due diligence checklists. It takes only the application's id. */
export function ChecklistResponses({ applicationId }: { applicationId: string }) {
  const can = useCan('assure.checklists.complete');
  return can ? <Chooser applicationId={applicationId} /> : null;
}
