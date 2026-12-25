// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's set-up as a file: downloading one programme's, and making a
// new draft programme from one. The file is checked here with the contract
// the server uses, and the server checks every step again as it imports.

import { call } from '@pixel-scientists/domain/api';
import { Button, Checkbox, Dialog, Link, asProblem, useNavigate } from '@pixel-scientists/ui';
import { useId, useRef, useState } from 'react';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  exportProgrammeFile,
  importProgrammeFile,
  MAX_FILE_ROUNDS,
  PROGRAMME_FILE_MAX_BYTES,
  programmeFileSchema,
  type ProgrammeFile,
  type ProgrammeImport,
} from '../../contracts/index.ts';
import { saveText } from '../export/save.ts';
import { programmePath } from './paths.ts';

const NOT_A_FILE =
  'This file is not a programme set-up file. Choose a file downloaded from a programme page.';
const TOO_LARGE = 'This file is too large to be a programme set-up file.';
const TRY_AGAIN = 'Something went wrong. Try again.';

/** The file's name: the programme's title in lower case, with dashes. */
export function fileName(title: string): string {
  const slug = title
    .toLocaleLowerCase(LANGUAGE)
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${slug === '' ? 'programme' : slug}-set-up.json`;
}

/** What went wrong with a set-up file, under the page's header; nothing when all is well. */
export function FileProblem({ title, messages }: { title: string; messages: readonly string[] }) {
  return (
    <div role="alert" className="text-body text-danger empty:hidden">
      {messages.length > 0 && (
        <>
          <p className="font-medium">{title}</p>
          <ul className="list-disc pl-5">
            {messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** What an import could not bring, under the page's header, with the way to the new programme. */
export function LeftOut({ made }: { made: ProgrammeImport | null }) {
  return (
    <div role="status" className="text-body text-ink empty:hidden">
      {made !== null && (
        <>
          <p className="font-medium">
            <Link to={programmePath(made.id)}>{made.title}</Link> is imported as a draft, without
            these parts of the file
          </p>
          <ul className="list-disc pl-5">
            {made.leftOut.map((what) => (
              <li key={what}>{what}</li>
            ))}
          </ul>
          <p className="text-muted">Set up what you still need by hand. This list is not kept.</p>
        </>
      )}
    </div>
  );
}

/**
 * What a full file leaves out, under the page's header. It goes by the file
 * alone, which cannot say whether the programme has older rounds.
 */
export function FullFile({ file }: { file: ProgrammeFile | null }) {
  return (
    <div role="status" className="text-body text-ink empty:hidden">
      {file !== null && file.rounds.length >= MAX_FILE_ROUNDS && (
        <>
          <p className="font-medium">The set-up file has the newest {MAX_FILE_ROUNDS} rounds</p>
          <p>One file holds no more than that, so any older rounds are not in it.</p>
        </>
      )}
    </div>
  );
}

/**
 * Saves the programme's set-up as a file, with its business case and the
 * answers in their own fields only if they say so: the file may be for somebody else. Hands the file over through
 * `onSaved`, or null as a download starts, and says what went wrong through
 * `onProblem`.
 */
export function DownloadSetUp({
  programmeId,
  title,
  onSaved,
  onProblem,
}: {
  programmeId: string;
  title: string;
  onSaved: (file: ProgrammeFile | null) => void;
  onProblem: (messages: string[]) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [withCase, setWithCase] = useState(false);
  const [pending, setPending] = useState(false);
  const [withValues, setWithValues] = useState(false);
  const caseHint = useId();
  const valuesHint = useId();

  async function download() {
    if (pending) return;
    setPending(true);
    onProblem([]);
    onSaved(null);
    try {
      const file = await call(exportProgrammeFile, {
        params: { programmeId },
        query: {
          ...(withCase ? { case: 'true' } : {}),
          ...(withValues ? { values: 'true' } : {}),
        },
      });
      saveText(fileName(title), `${JSON.stringify(file, null, 2)}\n`, 'application/json');
      onSaved(file);
    } catch (error) {
      onProblem([asProblem(error)?.detail ?? TRY_AGAIN]);
    } finally {
      setPending(false);
      setAsking(false);
    }
  }

  return (
    <>
      <Button
        onClick={() => {
          setWithCase(false);
          setWithValues(false);
          setAsking(true);
        }}
      >
        Download set-up
      </Button>
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title="Download set-up"
        description="The file holds how the programme runs, for you or another funder to import. It holds nothing about who applied or voted."
        actions={
          <>
            <Button
              onClick={() => {
                setAsking(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              data-autofocus
              aria-disabled={pending || undefined}
              onClick={() => void download()}
            >
              {pending ? 'Downloading…' : 'Download'}
            </Button>
          </>
        }
      >
        <Checkbox
          label="Include the business case"
          checked={withCase}
          onCheckedChange={setWithCase}
          aria-describedby={caseHint}
        />
        <p id={caseHint} className="text-body text-muted">
          Its words and its budget, if one is written. Leave it out of a file for another
          organisation unless you want them to read it.
        </p>
        <Checkbox
          label="Include the answers in your own fields"
          checked={withValues}
          onCheckedChange={setWithValues}
          aria-describedby={valuesHint}
        />
        <p id={valuesHint} className="text-body text-muted">
          What this programme has in the fields your organisation added, apart from email addresses
          and phone numbers.
        </p>
      </Dialog>
    </>
  );
}

/** The file read and checked, or what is wrong with it, in words. */
export async function readProgrammeFile(
  file: File,
): Promise<{ file: ProgrammeFile } | { messages: string[] }> {
  if (file.size > PROGRAMME_FILE_MAX_BYTES) return { messages: [TOO_LARGE] };
  let content: unknown;
  try {
    content = JSON.parse(await file.text());
  } catch {
    return { messages: [NOT_A_FILE] };
  }
  const result = programmeFileSchema.safeParse(content);
  if (result.success) return { file: result.data };
  const shapeWrong = result.error.issues.some(
    (issue) =>
      issue.path.length === 0 || ['format', 'formatVersion'].includes(String(issue.path[0])),
  );
  if (shapeWrong) return { messages: [NOT_A_FILE] };
  return {
    messages: [...new Set(result.error.issues.map((issue) => issue.message))].slice(0, 5),
  };
}

/**
 * Makes a new draft programme from a set-up file, then opens it. Where parts
 * of the file were left out it stays, and hands them over through `onLeftOut`.
 * Says what went wrong through `onProblem`.
 */
export function ImportProgramme({
  onProblem,
  onLeftOut,
}: {
  onProblem: (messages: string[]) => void;
  onLeftOut: (made: ProgrammeImport | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const setMessages = onProblem;

  async function importFile(chosen: File) {
    setPending(true);
    setMessages([]);
    onLeftOut(null);
    try {
      const read = await readProgrammeFile(chosen);
      if ('messages' in read) {
        setMessages(read.messages);
        return;
      }
      const made = await call(importProgrammeFile, { body: read.file });
      if (made.leftOut.length === 0) navigate(programmePath(made.id));
      else onLeftOut(made);
    } catch (error) {
      const problem = asProblem(error);
      setMessages(
        problem === null
          ? [TRY_AGAIN]
          : [problem.detail, ...problem.errors.map((fault) => fault.message)].filter(
              (message, index, all) => all.indexOf(message) === index,
            ),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        aria-describedby={hintId}
        aria-disabled={pending || undefined}
        onClick={() => {
          if (!pending) input.current?.click();
        }}
      >
        {pending ? 'Importing…' : 'Import a programme'}
      </Button>
      <span id={hintId} hidden>
        Makes a new draft programme from a set-up file downloaded from a programme page.
      </span>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        aria-label="Programme set-up file to import"
        hidden
        onChange={(event) => {
          const [file] = event.currentTarget.files ?? [];
          // Clearing the box lets the same file be chosen again after a fix.
          event.currentTarget.value = '';
          if (file !== undefined) void importFile(file);
        }}
      />
    </>
  );
}
