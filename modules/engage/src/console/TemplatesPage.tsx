// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Mailing templates (#189): reusable words a new mailing starts from.
// Members who write mailings make, change and remove them; anyone who reads
// mailings sees them.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  PageHeader,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { createTemplate, MAX_BODY, removeTemplate, updateTemplate } from '../contracts/index.ts';
import type { Template, TemplateInput } from '../contracts/index.ts';
import { TemplateHistory } from './History.tsx';
import { loadTemplates } from './loaders.ts';
import { ConfirmDialog, FormDialog, Gate, LinkButton, None, EngageSections } from './Page.tsx';
import { ENGAGE_PATH, NEW_MAILING_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';
import { formatMoment } from './words.ts';

/** The dialog's boxes; the message's box is `message`, the request's field `body`. */
const boxFor = (field: string) => {
  const top = topField(field);
  return top === 'body' ? 'message' : top;
};

function TemplateDialog({
  template,
  onClose,
  saved,
}: {
  template?: Template;
  onClose: () => void;
  saved: () => Promise<void>;
}) {
  const [name, setName] = useState(template?.name ?? '');
  const [subject, setSubject] = useState(template?.subject ?? '');
  const [message, setMessage] = useState(template?.body ?? '');
  const opened = useOpened(template);
  const form = useSubmit(
    ['name', 'subject', 'message'],
    naming(boxFor, async () => {
      const body: TemplateInput = { name, subject, body: message };
      if (template === undefined) await call(createTemplate, { body });
      else
        await opened((options) =>
          call(updateTemplate, { params: { templateId: template.id }, body }, options),
        );
      await saved();
    }),
  );
  return (
    <FormDialog
      title={template === undefined ? 'New template' : 'Change template'}
      description="Mailings already made from it keep their own words."
      submit="Save template"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="name"
        label="Name"
        hint="For you and your colleagues. It is never sent."
        error={form.errorFor('name')}
      >
        <Input
          value={name}
          autoComplete="off"
          onChange={(event) => {
            setName(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id="subject" label="Subject" error={form.errorFor('subject')}>
        <Input
          value={subject}
          autoComplete="off"
          onChange={(event) => {
            setSubject(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="message"
        label="Message"
        hint="Write to everyone at once: do not name or describe one person."
        error={form.errorFor('message')}
      >
        <Textarea
          value={message}
          rows={10}
          maxLength={MAX_BODY}
          onChange={(event) => {
            setMessage(event.currentTarget.value);
          }}
        />
      </FormField>
      {template !== undefined && <TemplateHistory templateId={template.id} />}
    </FormDialog>
  );
}

type Open = { kind: 'new' } | { kind: 'change' | 'remove'; template: Template } | null;

function TemplateList({ initial }: { initial: readonly Template[] }) {
  const manage = useCan('engage.mailings.manage');
  const [templates, setTemplates] = useState(initial);
  const [open, setOpen] = useState<Open>(null);
  const reload = async () => {
    setTemplates((await loadTemplates()).templates);
    setOpen(null);
  };
  const close = () => {
    setOpen(null);
  };

  const columns: Column<Template>[] = [
    {
      key: 'name',
      header: 'Template',
      rowHeader: true,
      cell: (row) => (
        <span className="flex min-w-48 max-w-96 flex-col wrap-anywhere whitespace-normal">
          {row.name}
          <span className="text-sm font-normal text-muted">
            {row.subject === '' ? 'No subject yet' : row.subject}
          </span>
        </span>
      ),
    },
    {
      key: 'length',
      header: 'Message',
      cell: (row) =>
        row.body === '' ? (
          <None words="Not written yet" />
        ) : (
          `${formatNumber(row.body.split(/\s+/).filter(Boolean).length)} words`
        ),
    },
    { key: 'updated', header: 'Last changed', cell: (row) => formatMoment(row.updatedAt) },
    ...(manage
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'end' as const,
            cell: (row: Template) => (
              <span className="flex justify-end gap-2">
                <Button
                  onClick={() => {
                    setOpen({ kind: 'change', template: row });
                  }}
                >
                  Change <span className="sr-only">{row.name}</span>
                </Button>
                <Button
                  variant="dangerOutline"
                  onClick={() => {
                    setOpen({ kind: 'remove', template: row });
                  }}
                >
                  Remove <span className="sr-only">{row.name}</span>
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Communications', to: ENGAGE_PATH }, { label: 'Templates' }]}
        title="Mailing templates"
        description="Words you send often, such as a newsletter's opening or an invitation. A new mailing can start from one."
        actions={
          manage && (
            <>
              <LinkButton to={NEW_MAILING_PATH}>New mailing</LinkButton>
              <Button
                variant="primary"
                onClick={() => {
                  setOpen({ kind: 'new' });
                }}
              >
                New template
              </Button>
            </>
          )
        }
      >
        <EngageSections />
      </PageHeader>
      {templates.length === 0 ? (
        <EmptyState title="No templates yet" headingLevel="h2">
          <p>
            Make one here, or save a mailing&rsquo;s words as a template from its page. New mailings
            can then start from it.
          </p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Mailing templates"
          captionHidden
          columns={columns}
          rows={templates}
          rowKey={(row) => row.id}
        />
      )}
      {open?.kind === 'new' && <TemplateDialog onClose={close} saved={reload} />}
      {open?.kind === 'change' && (
        <TemplateDialog template={open.template} onClose={close} saved={reload} />
      )}
      {open?.kind === 'remove' && (
        <ConfirmDialog
          title="Remove this template?"
          description="Mailings made from it keep their words. You cannot undo this."
          submit="Remove template"
          tone="danger"
          onClose={close}
          action={async () => {
            await call(removeTemplate, { params: { templateId: open.template.id } });
            await reload();
          }}
        />
      )}
    </>
  );
}

function Templates() {
  const { state, retry } = useLoad(loadTemplates);
  return (
    <WhenLoaded state={state} label="Loading templates" retry={retry}>
      {({ templates }) => <TemplateList initial={templates} />}
    </WhenLoaded>
  );
}

export default function TemplatesPage() {
  return (
    <Gate permission="engage.mailings.read" title="Mailing templates">
      <Templates />
    </Gate>
  );
}
