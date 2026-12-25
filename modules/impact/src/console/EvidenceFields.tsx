// SPDX-License-Identifier: AGPL-3.0-or-later

import { apiBasePath, ProblemError, upload } from '@pixel-scientists/domain/api';
import { fileTypeExtensions, fileTypes } from '@pixel-scientists/domain/files';
import { Button, Dialog, FormField, Input, LoadingState } from '@pixel-scientists/ui';
import { useEffect, useId, useState } from 'react';

import { downloadResultEvidence, MAX_EVIDENCE, uploadResultEvidence } from '../contracts/index.ts';
import type { ResultInput } from '../contracts/index.ts';
import { loadResult } from './loaders.ts';
import { captionFrom } from './words.ts';

export type Evidence = ResultInput['evidence'];

/** The picker offers the types the server keeps; it checks each file again by its bytes. */
const accept = fileTypes.flatMap((type) => fileTypeExtensions[type]).join(',');

/** Where one of a saved result's files downloads from, made from ids alone. */
export const resultEvidenceHref = (resultId: string, fileId: string) =>
  `${apiBasePath}${downloadResultEvidence.path
    .replace(':resultId', encodeURIComponent(resultId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

export const captionBox = (index: number) => `evidence-${String(index)}-caption`;

/**
 * A result's evidence in its form: each file with a caption to change, a
 * download link once the result has saved it, and Remove; and a box to add
 * another. A file added here is scanned and stored as soon as it is chosen,
 * and the result links it when the form is saved.
 */
export function EvidenceFields({
  resultId,
  saved,
  evidence,
  onChange,
  errorFor,
  onBusy,
}: {
  /** The result being corrected, or undefined while it is recorded. */
  resultId: string | undefined;
  /** The files the result already holds, which can be downloaded. */
  saved: ReadonlySet<string>;
  evidence: Evidence;
  onChange: (evidence: Evidence) => void;
  errorFor: (field: string) => string | undefined;
  /** Whether an upload is under way, so the form waits for it. */
  onBusy: (busy: boolean) => void;
}) {
  const inputId = useId();
  const [uploading, setUploading] = useState<string | null>(null);
  const [problem, setProblem] = useState('');

  async function add(file: File) {
    setProblem('');
    setUploading(file.name);
    onBusy(true);
    try {
      const stored = await upload(uploadResultEvidence, {}, file);
      onChange([...evidence, { fileId: stored.id, caption: captionFrom(stored.name) }]);
    } catch (error) {
      setProblem(
        error instanceof ProblemError
          ? error.detail
          : 'The file was not added. Check your connection and try again.',
      );
    } finally {
      setUploading(null);
      onBusy(false);
    }
  }

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-body font-medium text-ink">Evidence</legend>
      {evidence.length === 0 && (
        <p className="text-body text-muted">No files yet. Add a report, a photo or a summary.</p>
      )}
      {evidence.map((item, index) => {
        const at = String(index + 1);
        const box = captionBox(index);
        return (
          <div key={item.fileId} className="flex flex-col gap-1">
            <FormField id={box} label={`Caption for file ${at}`} error={errorFor(box)}>
              <Input
                value={item.caption}
                autoComplete="off"
                onChange={(event) => {
                  const caption = event.currentTarget.value;
                  onChange(
                    evidence.map((entry, position) =>
                      position === index ? { ...entry, caption } : entry,
                    ),
                  );
                }}
              />
            </FormField>
            <div className="flex flex-wrap items-center gap-3">
              {resultId !== undefined && saved.has(item.fileId) ? (
                <a
                  className="text-body text-ink underline decoration-current/45 underline-offset-[0.22em]"
                  href={resultEvidenceHref(resultId, item.fileId)}
                >
                  Download file {at}
                </a>
              ) : (
                <span className="text-body text-muted">Added when you save</span>
              )}
              <Button
                variant="quiet"
                onClick={() => {
                  onChange(evidence.filter((_, position) => position !== index));
                }}
              >
                Remove file {at}
              </Button>
            </div>
          </div>
        );
      })}
      {evidence.length < MAX_EVIDENCE ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={inputId} className="text-body font-medium text-ink">
            Add a file
          </label>
          <p id={`${inputId}-hint`} className="text-body text-muted">
            A PDF, a Word or Excel file, an OpenDocument file, or a JPEG or PNG image, up to 10 MB.
            It is checked for viruses before it is kept.
          </p>
          <Input
            id={inputId}
            type="file"
            aria-describedby={`${inputId}-hint`}
            accept={accept}
            disabled={uploading !== null}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file !== undefined) void add(file);
            }}
          />
          <p role="status" className="text-body text-muted empty:hidden">
            {uploading === null ? '' : `Checking and adding ${uploading}…`}
          </p>
        </div>
      ) : (
        <p className="text-body text-muted">
          A result takes up to {String(MAX_EVIDENCE)} files. Remove one to add another.
        </p>
      )}
      {problem !== '' && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
    </fieldset>
  );
}

/** A result's files, to download, for anyone who may view results. */
export function EvidenceDialog({
  resultId,
  title,
  onClose,
}: {
  resultId: string;
  /** What the result is, such as "Young people reached, April 2026 to March 2027". */
  title: string;
  onClose: () => void;
}) {
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    loadResult(resultId).then(
      (result) => {
        setEvidence(result.evidence);
      },
      (error: unknown) => {
        setProblem(
          error instanceof ProblemError ? error.detail : 'Something went wrong. Try again.',
        );
      },
    );
  }, [resultId]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Evidence"
      description={title}
      actions={<Button onClick={onClose}>Close</Button>}
    >
      {problem !== null ? (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      ) : evidence === null ? (
        <LoadingState label="Loading the evidence" />
      ) : evidence.length === 0 ? (
        <p className="text-body text-muted">This result has no files now.</p>
      ) : (
        <ul role="list" className="flex flex-col gap-2">
          {evidence.map((item) => (
            <li key={item.fileId}>
              <a
                className="text-body text-ink underline decoration-current/45 underline-offset-[0.22em]"
                href={resultEvidenceHref(resultId, item.fileId)}
              >
                {item.caption}
              </a>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
