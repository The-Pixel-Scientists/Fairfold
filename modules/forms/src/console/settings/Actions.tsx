// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What can be done to a whole form: make another from it, close it now, or
// put it away. None of them touches a response.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  Dialog,
  FormField,
  Input,
  useNavigate,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { ConfirmDialog } from '@pixel-scientists/ui/form-builder';
import { useRef, useState } from 'react';

import { archiveForm, closeForm, copyForm, restoreForm } from '../../contracts/index.ts';
import type { Form } from '../../contracts/index.ts';
import { formatMoment } from '../format.ts';
import { formPath } from '../paths.ts';
import { standingOf } from '../words.ts';

const UNEXPECTED = 'Something went wrong. Try again.';
const wordsOf = (error: unknown) => {
  const found = asProblem(error);
  return found?.errors[0]?.message ?? found?.detail ?? UNEXPECTED;
};

/** The longest title a form takes. */
const TITLE_LENGTH = 200;
const COPY_OF = 'Copy of ';

function CopyDialog({ form, onClose }: { form: Form; onClose: () => void }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState(`${COPY_OF}${form.title}`.slice(0, TITLE_LENGTH));
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  // A try that may have arrived is sent again with its key, so it makes one form.
  const key = useRef<{ title: string; key: string }>(undefined);

  async function copy() {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const made = await call(
        copyForm,
        { params: { formId: form.id }, body: { title } },
        key.current?.title === title ? { idempotencyKey: key.current.key } : {},
      );
      navigate(formPath(made.id));
    } catch (error) {
      const unsure =
        error instanceof ProblemError && (error.status === 0 || error.status >= 500)
          ? error.idempotencyKey
          : null;
      key.current = unsure === null ? undefined : { title, key: unsure };
      setProblem(wordsOf(error));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Copy this form"
      description="Makes a new draft with the same questions and settings. The opening and closing times are left empty, and no response comes with it."
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" aria-disabled={busy || undefined} onClick={() => void copy()}>
            Copy form
          </Button>
        </>
      }
    >
      <FormField label="Title of the copy" error={problem === '' ? undefined : problem}>
        <Input
          data-autofocus
          value={title}
          maxLength={TITLE_LENGTH}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
      </FormField>
    </Dialog>
  );
}

type Asking = 'copy' | 'close' | 'archive' | null;

export function Actions({ form, onChanged }: { form: Form; onChanged: (form: Form) => void }) {
  const zone = useTenantTimeZone();
  const [asking, setAsking] = useState<Asking>(null);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const standing = standingOf(form, 0);
  const canClose = standing === 'open' || standing === 'opens_later';

  const ask = (what: Asking) => {
    setProblems([]);
    setSaid('');
    setAsking(what);
  };

  async function run(change: () => Promise<Form>, done: string) {
    setBusy(true);
    setProblems([]);
    try {
      onChanged(await change());
      setAsking(null);
      setSaid(done);
    } catch (error) {
      setProblems([wordsOf(error)]);
    } finally {
      setBusy(false);
    }
  }

  const params = { formId: form.id };
  return (
    <section aria-labelledby="actions-heading" className="flex max-w-2xl flex-col gap-4">
      <h2 id="actions-heading" className="text-lg font-semibold tracking-tight text-ink">
        {form.archivedAt === null ? 'Copy, close or archive' : 'Copy'}
      </h2>
      <p role="status" className="text-body text-muted empty:hidden">
        {said}
      </p>
      <ul role="list" className="flex flex-col gap-4">
        <li className="flex flex-col items-start gap-2">
          <p className="text-body text-ink">
            Use the same questions again, such as for next year’s survey.
          </p>
          <Button
            onClick={() => {
              ask('copy');
            }}
          >
            Copy form
          </Button>
        </li>
        {canClose && (
          <li className="flex flex-col items-start gap-2">
            <p className="text-body text-ink">
              {form.closesAt === null
                ? 'Stop taking responses now. The form has no closing time of its own.'
                : `Stop taking responses now, instead of on ${formatMoment(form.closesAt, zone)}.`}
            </p>
            <Button
              onClick={() => {
                ask('close');
              }}
            >
              Close form now
            </Button>
          </li>
        )}
        {form.archivedAt === null && (
          <li className="flex flex-col items-start gap-2">
            <p className="text-body text-ink">
              Put the form away when you have finished with it. You can bring it back.
            </p>
            <Button
              onClick={() => {
                ask('archive');
              }}
            >
              Archive form
            </Button>
          </li>
        )}
      </ul>
      {asking === 'copy' && (
        <CopyDialog
          form={form}
          onClose={() => {
            setAsking(null);
          }}
        />
      )}
      <ConfirmDialog
        open={asking === 'close'}
        title="Close this form now?"
        description="Nobody can answer from now on, and anyone part way through cannot send what they have written. People who open it read your message for a closed form. To open it again, change the closing time."
        confirm="Close form"
        cancel="Keep it open"
        pending={busy}
        problems={problems}
        onConfirm={() => void run(() => call(closeForm, { params }), 'The form is closed.')}
        onClose={() => {
          setAsking(null);
        }}
      />
      <ConfirmDialog
        open={asking === 'archive'}
        title="Archive this form?"
        description="It leaves the list of forms, and anyone who opens its link is told the form cannot be found. Its responses stay for as long as they are kept."
        confirm="Archive form"
        cancel="Keep it"
        pending={busy}
        problems={problems}
        onConfirm={() => void run(() => call(archiveForm, { params }), 'The form is archived.')}
        onClose={() => {
          setAsking(null);
        }}
      />
    </section>
  );
}

/** Brings an archived form back as it was: open again if its times say so. */
export function Restore({ form, onChanged }: { form: Form; onChanged: (form: Form) => void }) {
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function restore() {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      onChanged(await call(restoreForm, { params: { formId: form.id } }));
    } catch (error) {
      setProblem(wordsOf(error));
      setBusy(false);
    }
  }

  const reopens = standingOf({ ...form, archivedAt: null }, 0) === 'open';
  return (
    <div className="flex flex-col items-start gap-2">
      {reopens && <p>People can answer it again as soon as you bring it back.</p>}
      <Button aria-disabled={busy || undefined} onClick={() => void restore()}>
        Bring this form back
      </Button>
      {problem !== '' && (
        <p role="alert" className="text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}
