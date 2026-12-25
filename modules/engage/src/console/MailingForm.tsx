// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  Select,
  Textarea,
  useLeaveGuard,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { createMailing, MAX_BODY, updateMailing } from '../contracts/index.ts';
import type {
  Audience,
  AudienceOptions,
  Mailing,
  MailingInput,
  Template,
} from '../contracts/index.ts';
import { LinkButton } from './Page.tsx';
import { ENGAGE_PATH, mailingPath } from './paths.ts';
import { naming, topField } from './problems.ts';
import { EVERYONE } from './words.ts';

/** The form's boxes, first first. The message's box is `message`, the request's field `body`. */
const FIELDS = ['name', 'subject', 'message', 'audience', 'purpose', 'formId'];

const boxFor = (field: string) => {
  const top = topField(field);
  return top === 'body' ? 'message' : top;
};

/** An audience as one choice in a list: `everyone`, `list:<id>` or `segment:<id>`; empty for none yet. */
const choiceOf = (audience: Audience | null): string =>
  audience === null
    ? ''
    : audience.kind === 'everyone'
      ? 'everyone'
      : `${audience.kind}:${audience.id}`;

function audienceOf(choice: string): Audience | null {
  if (choice === 'everyone') return { kind: 'everyone' };
  const [kind, id] = choice.split(':');
  return (kind === 'list' || kind === 'segment') && id !== undefined ? { kind, id } : null;
}

interface Draft {
  name: string;
  subject: string;
  message: string;
  audience: string;
  purpose: string;
  formId: string;
}

const draftOf = (mailing?: Mailing): Draft => ({
  name: mailing?.name ?? '',
  subject: mailing?.subject ?? '',
  message: mailing?.body ?? '',
  audience: choiceOf(mailing?.audience ?? null),
  purpose: mailing?.purpose ?? '',
  formId: mailing?.formId ?? '',
});

/**
 * Writes a draft or, given one, changes it. Only the name is needed to
 * save; the rest is needed to send. Either way it opens the mailing's page
 * once saved.
 */
export function MailingForm({
  mailing,
  options,
  templates = [],
}: {
  mailing?: Mailing;
  options: AudienceOptions;
  /** For a new mailing, the templates it may start from. */
  templates?: readonly Template[];
}) {
  const navigate = useNavigate();
  const [initial] = useState(() => draftOf(mailing));
  const [draft, setDraft] = useState<Draft>(initial);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState('');

  useLeaveGuard(savedId === null && JSON.stringify(draft) !== JSON.stringify(initial));

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (savedId !== null) navigate(mailingPath(savedId));
  }, [savedId, navigate]);

  const opened = useOpened(mailing);
  const form = useSubmit(
    FIELDS,
    naming(boxFor, async () => {
      const body: MailingInput = {
        name: draft.name,
        subject: draft.subject,
        body: draft.message,
        audience: audienceOf(draft.audience),
        purpose: draft.purpose === '' ? null : draft.purpose,
        formId: draft.formId === '' ? null : draft.formId,
      };
      setSavedId(
        mailing === undefined
          ? (await call(createMailing, { body })).id
          : (
              await opened((options) =>
                call(updateMailing, { params: { mailingId: mailing.id }, body }, options),
              )
            ).id,
      );
    }),
  );

  if (mailing !== undefined && mailing.state !== 'draft') {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <Notice tone="warning" title="This mailing can no longer be changed">
          It has been sent or is waiting to send, so what went out stays on record. Write a new
          mailing to send something else.
        </Notice>
        <div>
          <LinkButton to={mailingPath(mailing.id)}>Back to mailing</LinkButton>
        </div>
      </div>
    );
  }

  const set = (change: Partial<Draft>) => {
    setDraft({ ...draft, ...change });
  };
  // A list or segment archived since the draft was saved is still its audience until someone chooses again.
  const gone =
    draft.audience !== '' &&
    draft.audience !== 'everyone' &&
    ![...options.lists, ...options.segments].some(({ id }) => draft.audience.endsWith(`:${id}`));
  // A form closed since the draft was saved stays chosen until someone chooses again; sending refuses it.
  const formGone = draft.formId !== '' && !options.forms.some(({ id }) => id === draft.formId);

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {mailing === undefined && templates.length > 0 && (
        <FormField
          id="template"
          label="Start from a template"
          hint="Copies its subject and message into this draft, replacing what is there."
        >
          <Select
            value={templateId}
            onChange={(event) => {
              const chosen = templates.find(({ id }) => id === event.currentTarget.value);
              setTemplateId(event.currentTarget.value);
              if (chosen !== undefined) {
                set({
                  name: draft.name === '' ? chosen.name : draft.name,
                  subject: chosen.subject,
                  message: chosen.body,
                });
              }
            }}
          >
            <option value="">No template</option>
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <FormField
        id="name"
        label="Name"
        hint="For you and your colleagues. It is never sent."
        error={form.errorFor('name')}
      >
        <Input
          value={draft.name}
          autoComplete="off"
          onChange={(event) => {
            set({ name: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="subject"
        label="Subject"
        hint="The subject line people see in their inbox."
        error={form.errorFor('subject')}
      >
        <Input
          value={draft.subject}
          autoComplete="off"
          onChange={(event) => {
            set({ subject: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="message"
        label="Message"
        hint={`Plain text, up to ${formatNumber(MAX_BODY)} characters. Leave a blank line between paragraphs. We add a link to unsubscribe at the end.`}
        error={form.errorFor('message')}
      >
        <Textarea
          rows={12}
          value={draft.message}
          onChange={(event) => {
            set({ message: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="audience"
        label="Who it goes to"
        hint="A list or segment gives its people, and the current contacts of its organisations. Whoever you choose, only people who have agreed are written to."
        error={form.errorFor('audience')}
      >
        <Select
          value={draft.audience}
          onChange={(event) => {
            set({ audience: event.currentTarget.value });
          }}
        >
          <option value="">Choose later</option>
          <option value="everyone">{EVERYONE}</option>
          {gone && <option value={draft.audience}>No longer available: choose again</option>}
          {options.lists.length > 0 && (
            <optgroup label="Lists">
              {options.lists.map(({ id, name }) => (
                <option key={id} value={`list:${id}`}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
          {options.segments.length > 0 && (
            <optgroup label="Segments">
              {options.segments.map(({ id, name }) => (
                <option key={id} value={`segment:${id}`}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
      </FormField>
      <FormField
        id="purpose"
        label="What they agreed to hear about"
        hint="The mailing goes only to people who said yes to this, by email."
        error={form.errorFor('purpose')}
      >
        <Select
          value={draft.purpose}
          onChange={(event) => {
            set({ purpose: event.currentTarget.value });
          }}
        >
          <option value="">Choose later</option>
          {options.purposes
            .filter(({ key, archived }) => !archived || key === draft.purpose)
            .map(({ key, label, archived }) => (
              <option key={key} value={key}>
                {archived ? `${label} (no longer offered)` : label}
              </option>
            ))}
        </Select>
      </FormField>
      {(options.forms.length > 0 || draft.formId !== '') && (
        <FormField
          id="formId"
          label="Ask them to answer a form (optional)"
          hint="Each email ends with a link to the form. Anyone who has already answered it is left out, so you can send the same mailing again as a reminder. Only forms people answer when signed in are listed, as they show who answered."
          error={form.errorFor('formId')}
        >
          <Select
            value={draft.formId}
            onChange={(event) => {
              set({ formId: event.currentTarget.value });
            }}
          >
            <option value="">No form</option>
            {formGone && <option value={draft.formId}>No longer open: choose again</option>}
            {options.forms.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save draft
        </Button>
        <LinkButton to={mailing === undefined ? ENGAGE_PATH : mailingPath(mailing.id)}>
          Cancel
        </LinkButton>
      </div>
    </form>
  );
}
