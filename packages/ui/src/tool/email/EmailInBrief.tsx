// SPDX-License-Identifier: AGPL-3.0-or-later

import { fileSize, formatWhen, useTenantTimeZone } from '../../index.ts';

/** What was read from an email's file, to check before it is kept. */
export interface BriefEmail {
  readonly subject: string;
  readonly from: string;
  readonly to?: readonly string[];
  /** Null when the email does not say. */
  readonly sentAt: string | null;
  readonly body: string;
  readonly files: readonly { readonly name: string; readonly bytes: number }[];
}

export function EmailInBrief({ email }: { email: BriefEmail }) {
  const zone = useTenantTimeZone();
  const facts: readonly (readonly [string, string])[] = [
    ['From', email.from],
    ...(email.to === undefined || email.to.length === 0
      ? []
      : [['To', email.to.join(', ')] as const]),
    ['Sent', email.sentAt === null ? 'It does not say' : formatWhen(email.sentAt, zone)],
    ...(email.files.length === 0
      ? []
      : [
          [
            'Attached',
            email.files.map(({ name, bytes }) => `${name} (${fileSize(bytes)})`).join(', '),
          ] as const,
        ]),
  ];
  return (
    <section aria-label="The email" className="flex flex-col gap-3 text-body">
      <p className="font-semibold text-ink wrap-anywhere">{email.subject || '(no subject)'}</p>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-muted">{name}</dt>
            <dd className="text-ink wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      {/* Reached with the keyboard, so a long email can be scrolled without a mouse. */}
      <div
        role="region"
        aria-label="What it says"
        tabIndex={0}
        className="max-h-48 overflow-y-auto rounded-md border border-divider bg-canvas p-3 wrap-anywhere whitespace-pre-wrap text-ink"
      >
        {email.body || 'This email has no text.'}
      </div>
    </section>
  );
}
