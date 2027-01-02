// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The way an email gets into a page (ADR 0110): dragged from a mail program
// or a folder onto any part of the page, chosen as a file, copied and pasted
// as a file, or pasted as words. Several at once are taken one after
// another. What becomes of each is for the page that asks. Dropping is an
// extra: every email can also be chosen with the keyboard.

import { MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Button, buttonLook, Disclosure } from '../../index.ts';
import { PasteEmail } from './PasteEmail.tsx';
import { isEmailFile, mayBeEmail, notHandedOver, programHelp, programOf } from './program.ts';

/** One email to read, and how to go on to the next. */
export interface EmailToRead {
  /** Unique to this email on this page, for React. */
  readonly key: string;
  readonly file: File;
  /** Such as "2 of 3", or null for one alone. */
  readonly place: string | null;
  /** Done with it, or left out: shows the next, if there is one. */
  readonly next: () => void;
}

interface Waiting {
  readonly files: readonly { readonly key: string; readonly file: File }[];
  readonly total: number;
}

const NONE: Waiting = { files: [], total: 0 };
const NOT_EMAILS = 'That is not an email. Add one saved as an .eml or .msg file.';
const EMPTY =
  'Your mail program passed over an empty file. Drag the email onto your desktop first, then drop it here from there.';
const TOO_LARGE = 'An email can be up to 10 MB, with what is attached to it.';

/**
 * The email's file under a plain name: a mail program names the file by the
 * subject, which can name a person or hold a character a file name cannot.
 */
const plainly = (file: File): File =>
  new File([file], /\.msg$/i.test(file.name) ? 'email.msg' : 'email.eml');

export function DropEmail({
  prompt,
  children,
}: {
  /** What dropping an email does, shown over the page while one is dragged. */
  prompt: string;
  /** What to show for an email, normally a dialog that says where it will go. */
  children: (email: EmailToRead) => ReactNode;
}) {
  const inputId = useId();
  const [waiting, setWaiting] = useState(NONE);
  const [over, setOver] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [problem, setProblem] = useState('');
  const [first] = waiting.files;
  const busy = pasting || first !== undefined;

  const take = useCallback((files: readonly File[]) => {
    const emails = files.filter(isEmailFile);
    const small = emails.filter(({ size }) => size > 0 && size <= MAX_FILE_BYTES);
    setProblem(
      emails.length < files.length
        ? NOT_EMAILS
        : emails.some(({ size }) => size === 0)
          ? EMPTY
          : small.length < emails.length
            ? TOO_LARGE
            : '',
    );
    if (small.length > 0) {
      setWaiting({
        files: small.map((file) => ({ key: crypto.randomUUID(), file: plainly(file) })),
        total: small.length,
      });
    }
  }, []);
  const next = useCallback(() => {
    setWaiting(({ files, total }) => (files.length > 1 ? { files: files.slice(1), total } : NONE));
  }, []);

  // A drag that starts on the page itself, such as a link's, is not an email.
  const ours = useRef(false);
  // Before the page is painted, so a drop on what it shows is never missed.
  useLayoutEffect(() => {
    const started = () => {
      ours.current = true;
    };
    const ended = () => {
      ours.current = false;
      setOver(false);
    };
    const dragged = (event: DragEvent) => {
      const { dataTransfer } = event;
      // Something under the pointer takes files itself.
      const taken = event.defaultPrevented;
      const wanted = !taken && !ours.current && dataTransfer !== null && mayBeEmail(dataTransfer);
      setOver(wanted && !busy);
      if (!wanted) return;
      event.preventDefault();
      dataTransfer.dropEffect = busy ? 'none' : 'copy';
    };
    const left = (event: DragEvent) => {
      if (event.relatedTarget === null) setOver(false);
    };
    const dropped = (event: DragEvent) => {
      setOver(false);
      const { dataTransfer } = event;
      if (event.defaultPrevented || ours.current || dataTransfer === null) return;
      if (!mayBeEmail(dataTransfer)) return;
      // Left alone, the browser would open the file in place of the page.
      event.preventDefault();
      if (busy) return;
      const files = Array.from(dataTransfer.files);
      if (files.length > 0) {
        take(files);
        return;
      }
      const program = programOf(dataTransfer);
      setProblem(program === null ? NOT_EMAILS : notHandedOver(program));
    };
    const pasted = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []).filter(isEmailFile);
      if (busy || event.defaultPrevented || files.length === 0) return;
      event.preventDefault();
      take(files);
    };
    document.addEventListener('dragstart', started);
    document.addEventListener('dragend', ended);
    document.addEventListener('dragover', dragged);
    document.addEventListener('dragleave', left);
    document.addEventListener('drop', dropped);
    document.addEventListener('paste', pasted);
    return () => {
      document.removeEventListener('dragstart', started);
      document.removeEventListener('dragend', ended);
      document.removeEventListener('dragover', dragged);
      document.removeEventListener('dragleave', left);
      document.removeEventListener('drop', dropped);
      document.removeEventListener('paste', pasted);
    };
  }, [busy, take]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <input
          id={inputId}
          type="file"
          accept=".eml,.msg"
          multiple
          className="peer sr-only"
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            // Choosing the same file again must still count as a change.
            event.currentTarget.value = '';
            if (files.length > 0) take(files);
          }}
        />
        <label
          htmlFor={inputId}
          {...buttonLook(
            'secondary',
            'cursor-pointer peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus',
          )}
        >
          Add an email
        </label>
        <Button
          variant="quiet"
          onClick={() => {
            setProblem('');
            setPasting(true);
          }}
        >
          Paste one instead
        </Button>
        <span className="text-body text-muted pointer-coarse:hidden">
          or drop one anywhere on this page
        </span>
      </div>
      {problem !== '' && (
        <p role="alert" className="max-w-prose text-body font-medium text-danger">
          {problem}
        </p>
      )}
      <Disclosure label="If your mail program will not let you drop it">
        <dl className="flex max-w-prose flex-col gap-2 text-body">
          {Object.values(programHelp).map(({ name, how }) => (
            <div key={name}>
              <dt className="font-medium text-ink">{name}</dt>
              <dd className="text-muted">{how} Then drop the file here, or choose it.</dd>
            </div>
          ))}
        </dl>
      </Disclosure>
      {over && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[rgb(10_11_13/0.35)] p-gutter"
        >
          <p className="rounded-lg border-2 border-dashed border-accent bg-surface px-8 py-10 text-center text-lg font-semibold text-ink shadow-(--shadow-overlay)">
            {prompt}
          </p>
        </div>
      )}
      {pasting && (
        <PasteEmail
          onClose={() => {
            setPasting(false);
          }}
          onEmail={(file) => {
            setPasting(false);
            take([file]);
          }}
        />
      )}
      {first !== undefined &&
        children({
          ...first,
          place:
            waiting.total === 1
              ? null
              : `${String(waiting.total - waiting.files.length + 1)} of ${String(waiting.total)}`,
          next,
        })}
    </div>
  );
}
