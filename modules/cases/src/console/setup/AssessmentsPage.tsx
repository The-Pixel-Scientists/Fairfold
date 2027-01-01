// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  Link,
  Tag,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  createAssessmentForm,
  listAssessmentForms,
  updateAssessmentForm,
} from '../../contracts/index.ts';
import type { AssessmentForm } from '../../contracts/index.ts';
import { lastField, naming } from '../forms.ts';
import { FormDialog, None, RowButton, TextBox } from '../Page.tsx';
import { assessmentFormPath, ASSESSMENTS_PATH } from '../paths.ts';
import { SetUp } from './SetUp.tsx';

const loadForms = async () => (await call(listAssessmentForms, {})).forms;

function AssessmentDialog({
  assessment,
  onSaved,
  onClose,
}: {
  assessment: AssessmentForm | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [name, setName] = useState(assessment?.name ?? '');
  const [purpose, setPurpose] = useState(assessment?.purpose ?? '');
  const [inUse, setInUse] = useState(assessment?.inUse ?? true);
  const opened = useOpened(assessment);
  const form = useSubmit(
    ['name', 'purpose'],
    naming(lastField, async () => {
      const body = { name, purpose, inUse };
      if (assessment === null) {
        const made = await call(createAssessmentForm, { body });
        navigate(assessmentFormPath(made.id));
        return;
      }
      await opened((options) =>
        call(updateAssessmentForm, { params: { formId: assessment.id }, body }, options),
      );
      onSaved();
    }),
  );
  return (
    <FormDialog
      title={assessment === null ? 'Add an assessment' : `Change ${assessment.name}`}
      {...(assessment === null ? { description: 'You write its questions next.' } : {})}
      submit={assessment === null ? 'Add assessment' : 'Save assessment'}
      form={form}
      onClose={onClose}
    >
      <TextBox
        id="name"
        label="Name"
        value={name}
        error={form.errorFor('name')}
        onChange={setName}
      />
      <TextBox
        id="purpose"
        label="When to use it"
        optional
        value={purpose}
        error={form.errorFor('purpose')}
        onChange={setPurpose}
      />
      {assessment !== null && (
        <div>
          <Checkbox
            label="In use: staff can start a new one"
            checked={inUse}
            onCheckedChange={setInUse}
          />
        </div>
      )}
    </FormDialog>
  );
}

function Assessments() {
  const { state, retry } = useLoad(loadForms);
  const [asked, setAsked] = useState<{ assessment: AssessmentForm | null } | null>(null);
  const columns: readonly Column<AssessmentForm>[] = [
    {
      key: 'name',
      header: 'Assessment',
      rowHeader: true,
      cell: (row) => (
        <span className="flex min-w-48 flex-col wrap-anywhere whitespace-normal">
          <Link to={assessmentFormPath(row.id)}>{row.name}</Link>
          {row.purpose !== '' && (
            <span className="text-sm font-normal text-muted">{row.purpose}</span>
          )}
        </span>
      ),
    },
    {
      key: 'version',
      header: 'Version in use',
      cell: (row) => (row.version === null ? <None said="Not published" /> : row.version),
    },
    {
      key: 'state',
      header: 'Status',
      cell: (row) =>
        !row.inUse ? (
          <Tag>Put away</Tag>
        ) : row.version === null ? (
          <Tag tone="warning">Not published yet</Tag>
        ) : row.hasDraft ? (
          <Tag tone="info">Has changes to publish</Tag>
        ) : (
          <Tag tone="success">In use</Tag>
        ),
    },
    {
      key: 'change',
      header: 'Change',
      cell: (row) => (
        <RowButton
          label="Rename or put away"
          target={row.name}
          onClick={() => {
            setAsked({ assessment: row });
          }}
        />
      ),
    },
  ];
  const add = (
    <Button
      variant="primary"
      onClick={() => {
        setAsked({ assessment: null });
      }}
    >
      Add an assessment
    </Button>
  );
  return (
    <WhenLoaded state={state} label="Loading assessments" retry={retry}>
      {(forms) => (
        <>
          {forms.length === 0 ? (
            <EmptyState title="No assessments yet" action={add}>
              <p>Such as a first meeting, a risk assessment, or a review you repeat.</p>
            </EmptyState>
          ) : (
            <>
              <div>{add}</div>
              <DataTable
                caption="Assessments"
                captionHidden
                columns={columns}
                rows={forms}
                rowKey={(row) => row.id}
              />
            </>
          )}
          {asked !== null && (
            <AssessmentDialog
              assessment={asked.assessment}
              onSaved={() => {
                setAsked(null);
                retry();
              }}
              onClose={() => {
                setAsked(null);
              }}
            />
          )}
        </>
      )}
    </WhenLoaded>
  );
}

export default function AssessmentsPage() {
  return (
    <SetUp
      at={ASSESSMENTS_PATH}
      description="The questions your team asks. One already started keeps the questions it was started with."
    >
      <Assessments />
    </SetUp>
  );
}
