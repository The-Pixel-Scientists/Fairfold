// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, ErrorSummary, Panel } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

/** One part of the settings with a form of its own. */
export function SettingsForm({
  title,
  about,
  submit,
  form,
  children,
}: {
  title: string;
  about?: ReactNode;
  submit: string;
  form: UseSubmit;
  children: ReactNode;
}) {
  return (
    <Panel title={title}>
      {about !== undefined && <p className="max-w-prose text-body text-muted">{about}</p>}
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {children}
        <div>
          <Button type="submit" aria-disabled={form.pending || undefined}>
            {submit}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
