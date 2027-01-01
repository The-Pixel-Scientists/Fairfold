// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  DataTable,
  FormField,
  Input,
  PageHeader,
  Tag,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addRequestTemplate,
  removeRequestTemplate,
  updateRequestTemplate,
} from '../contracts/index.ts';
import type { RequestTemplate } from '../contracts/index.ts';
import { AskedFields, asksNothing } from './Asked.tsx';
import type { Asked } from './Asked.tsx';
import { loadTemplates } from './loaders.ts';
import { ConfirmDialog, FormDialog, Gate, RowButton, Said } from './Page.tsx';
import { PASSPORT_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';
import { SectionNav } from './SectionNav.tsx';
import { sectionWords } from './words.ts';

function TemplateDialog({
  template,
  onClose,
  onSaved,
}: {
  template?: RequestTemplate;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const [name, setName] = useState(template?.name ?? '');
  const [forApplicants, setForApplicants] = useState(template?.forApplicants ?? false);
  const [asked, setAsked] = useState<Asked>(template ?? asksNothing);
  const opened = useOpened(template);
  const form = useSubmit(
    ['name', 'sections', 'documents'],
    naming(topField, async () => {
      const body = {
        name,
        sections: [...asked.sections],
        documents: [...asked.documents],
        forApplicants,
      };
      await (template === undefined
        ? call(addRequestTemplate, { body })
        : opened((options) =>
            call(updateRequestTemplate, { params: { templateId: template.id }, body }, options),
          ));
      onSaved(template === undefined ? 'Question set added.' : 'Question set saved.');
    }),
  );
  return (
    <FormDialog
      title={template === undefined ? 'Add a question set' : `Edit ${template.name}`}
      submit="Save question set"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="name"
        label="Name"
        hint="Only your own staff see this, such as Small grants checks."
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
      <Checkbox
        label="Offer this to applicants, so they can send their profile with an application"
        checked={forApplicants}
        onCheckedChange={setForApplicants}
      />
      <AskedFields value={asked} onChange={setAsked} errorFor={form.errorFor} />
    </FormDialog>
  );
}

type Open =
  | { readonly do: 'edit'; readonly template?: RequestTemplate }
  | {
      readonly do: 'remove';
      readonly template: RequestTemplate;
    };

function Page() {
  const { state, retry } = useLoad(loadTemplates);
  const [open, setOpen] = useState<Open | null>(null);
  const [notice, setNotice] = useState('');
  const close = () => {
    setOpen(null);
  };
  const done = (words: string) => {
    close();
    setNotice(words);
    retry();
  };
  const columns: readonly Column<RequestTemplate>[] = [
    {
      key: 'name',
      header: 'Question set',
      rowHeader: true,
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-2">
          {row.name}
          {row.forApplicants && <Tag tone="info">Offered to applicants</Tag>}
        </span>
      ),
    },
    {
      key: 'asks',
      header: 'Asks for',
      cell: (row) => (
        <span className="block max-w-xl min-w-60 wrap-anywhere whitespace-normal">
          {[
            ...row.sections.map((section) => sectionWords[section]),
            ...row.documents.map((document) => document.name),
          ].join('; ')}
        </span>
      ),
    },
    {
      key: 'change',
      header: 'Change',
      cell: (row) => (
        <span className="flex flex-wrap gap-x-3">
          <RowButton
            about={row.name}
            onClick={() => {
              setOpen({ do: 'edit', template: row });
            }}
          >
            Edit
          </RowButton>
          <RowButton
            variant="dangerOutline"
            about={row.name}
            onClick={() => {
              setOpen({ do: 'remove', template: row });
            }}
          >
            Remove
          </RowButton>
        </span>
      ),
    },
  ];
  return (
    <>
      <PageHeader
        title="Question sets"
        description="What you usually ask organisations for, saved so that a request takes a minute. One of them can be offered to applicants on their own applications."
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Question sets' },
        ]}
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setOpen({ do: 'edit' });
            }}
          >
            Add a question set
          </Button>
        }
      >
        <SectionNav />
      </PageHeader>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading question sets" retry={retry}>
        {({ templates }) => (
          <DataTable
            caption="Question sets"
            captionHidden
            columns={columns}
            rows={templates}
            rowKey={(row) => row.id}
            empty="None yet. Add one for each kind of check you make."
          />
        )}
      </WhenLoaded>
      {open?.do === 'edit' && (
        <TemplateDialog
          {...(open.template === undefined ? {} : { template: open.template })}
          onClose={close}
          onSaved={done}
        />
      )}
      {open?.do === 'remove' && (
        <ConfirmDialog
          title={`Remove ${open.template.name}?`}
          description="Requests already made from it do not change."
          submit="Remove"
          tone="danger"
          action={async () => {
            await call(removeRequestTemplate, { params: { templateId: open.template.id } });
            done('Question set removed.');
          }}
          onClose={close}
        />
      )}
    </>
  );
}

export default function TemplatesPage() {
  return (
    <Gate permission="passport.requests.manage" title="Question sets">
      <Page />
    </Gate>
  );
}
