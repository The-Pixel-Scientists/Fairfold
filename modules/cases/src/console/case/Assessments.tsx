// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The assessments done on a case, and starting another. Each keeps the
// questions it was started with, whatever is changed in the design later.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  DateInput,
  EmptyState,
  Link,
  Tag,
  useNavigate,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { isLive, startCaseAssessment } from '../../contracts/index.ts';
import type { AssessmentSummary } from '../../contracts/index.ts';
import { lastField, naming } from '../forms.ts';
import { FormDialog, nameOf, SelectBox } from '../Page.tsx';
import { caseAssessmentPath } from '../paths.ts';
import { formatDay } from '../words.ts';
import type { PartProps } from './CasePage.tsx';

function StartDialog({ record, choices, onClose }: PartProps & { onClose: () => void }) {
  const navigate = useNavigate();
  const forms = choices.options.assessmentForms;
  const [formId, setFormId] = useState((forms.length === 1 ? forms[0]?.id : '') ?? '');
  const [doneOn, setDoneOn] = useState<string | null>(todayIn(useTenantTimeZone()));
  const form = useSubmit(
    ['formId', 'doneOn'],
    naming(lastField, async () => {
      const made = await call(startCaseAssessment, {
        params: { caseId: record.id },
        body: { formId, doneOn: doneOn ?? '' },
      });
      navigate(caseAssessmentPath(record.id, made.id));
    }),
  );
  return (
    <FormDialog
      title="Start an assessment"
      description="You can save it part way and come back."
      submit="Start"
      form={form}
      onClose={onClose}
    >
      <SelectBox
        id="formId"
        label="Which one"
        value={formId}
        none="Choose one"
        options={forms.map(({ id, name }) => ({ value: id, label: name ?? 'An assessment' }))}
        error={form.errorFor('formId')}
        onChange={setFormId}
      />
      <DateInput
        id="doneOn"
        legend="Date of the assessment"
        value={doneOn}
        error={form.errorFor('doneOn')}
        onChange={setDoneOn}
      />
    </FormDialog>
  );
}

export function Assessments(part: PartProps) {
  const { record, choices } = part;
  const [starting, setStarting] = useState(false);
  const may = record.can.work && isLive(record.state);
  const offers = choices.options.assessmentForms.length > 0;
  const columns: readonly Column<AssessmentSummary>[] = [
    {
      key: 'name',
      header: 'Assessment',
      rowHeader: true,
      cell: (row) => <Link to={caseAssessmentPath(record.id, row.id)}>{row.name}</Link>,
    },
    { key: 'on', header: 'Date', cell: (row) => formatDay(row.doneOn) },
    { key: 'by', header: 'Done by', cell: (row) => nameOf(row.by) },
    {
      key: 'state',
      header: 'Status',
      cell: (row) =>
        row.finishedAt === null ? (
          <Tag tone="warning">Not finished</Tag>
        ) : (
          <Tag tone="success">Finished</Tag>
        ),
    },
  ];
  const start = may && offers && (
    <Button
      variant="primary"
      onClick={() => {
        setStarting(true);
      }}
    >
      Start an assessment
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      {record.assessments.length === 0 ? (
        <EmptyState title="No assessments yet" action={start}>
          <p>
            {offers
              ? 'Do one at the start and again later, so you can both see what has changed.'
              : 'Your organisation has not designed one yet. An administrator can, in the Case Management settings.'}
          </p>
        </EmptyState>
      ) : (
        <>
          {start && <div>{start}</div>}
          <DataTable
            caption="Assessments on this case, newest first"
            captionHidden
            columns={columns}
            rows={record.assessments}
            rowKey={(row) => row.id}
          />
        </>
      )}
      {starting && (
        <StartDialog
          {...part}
          onClose={() => {
            setStarting(false);
          }}
        />
      )}
    </div>
  );
}
