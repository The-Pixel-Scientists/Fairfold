// SPDX-License-Identifier: AGPL-3.0-or-later

import { emailSchema } from '@pixel-scientists/domain/auth';
import { instantAt } from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import { useSubmit, useTenantTimeZone } from '../../index.ts';
import { AreaField, TextField } from '../fields.tsx';
import { FormDialog } from '../Page.tsx';
import { refuseFields } from '../problems.ts';
import { pastedEmail } from './write.ts';

const ADDRESS = 'Enter an email address, such as name@example.org.';

const blank = { from: '', to: '', subject: '', sentAt: '', body: '' };

/** The words of an email, for one that cannot be saved to a file. */
export function PasteEmail({
  onEmail,
  onClose,
}: {
  onEmail: (file: File) => void;
  onClose: () => void;
}) {
  const zone = useTenantTimeZone();
  const [email, setEmail] = useState(blank);
  const set = (field: keyof typeof blank) => (value: string) => {
    setEmail((before) => ({ ...before, [field]: value }));
  };
  const form = useSubmit(Object.keys(blank), () => {
    const from = emailSchema.safeParse(email.from);
    const to = email.to
      .split(/[\s,;]+/)
      .filter((address) => address !== '')
      .map((address) => emailSchema.safeParse(address));
    const sentAt = instantAt(zone, email.sentAt);
    refuseFields([
      ...(from.success ? [] : [{ field: 'from', message: ADDRESS }]),
      ...(to.every(({ success }) => success)
        ? []
        : [{ field: 'to', message: 'Enter email addresses with a comma between them.' }]),
      ...(sentAt === null
        ? [{ field: 'sentAt', message: 'Enter the date and time it was sent.' }]
        : []),
      ...(email.body.trim() === ''
        ? [{ field: 'body', message: 'Paste what the email says.' }]
        : []),
    ]);
    if (from.success && sentAt !== null) {
      onEmail(
        pastedEmail({
          from: from.data,
          to: to.flatMap(({ data }) => (data === undefined ? [] : [data])),
          subject: email.subject.trim(),
          sentAt,
          body: email.body,
        }),
      );
    }
    return Promise.resolve();
  });
  return (
    <FormDialog
      title="Paste an email"
      description="Use this when you cannot save the email to a file. Attachments do not come with it."
      submit="Read it"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="from"
        type="email"
        label="Who sent it"
        hint="Their email address."
        value={email.from}
        onChange={set('from')}
      />
      <TextField
        form={form}
        id="to"
        label="Who it was sent to (optional)"
        hint="Email addresses, with a comma between them."
        value={email.to}
        onChange={set('to')}
      />
      <TextField
        form={form}
        id="sentAt"
        type="datetime-local"
        label="When it was sent"
        className="max-w-64"
        value={email.sentAt}
        onChange={set('sentAt')}
      />
      <TextField
        form={form}
        id="subject"
        label="Subject (optional)"
        value={email.subject}
        onChange={set('subject')}
      />
      <AreaField
        form={form}
        id="body"
        label="What it says"
        rows={8}
        value={email.body}
        onChange={set('body')}
      />
    </FormDialog>
  );
}
