// SPDX-License-Identifier: AGPL-3.0-or-later
//
// For a safeguarding lead who is worried about someone: whether there is a
// case they are kept out of, and a way in for an hour. Asking is recorded
// on each case it finds, and so is everything read afterwards.

import { call } from '@pixel-scientists/domain/api';
import { openBreakGlass } from '@pixel-scientists/domain/platform/team';
import {
  BreakGlassDialog,
  Button,
  DataTable,
  DateInput,
  EmptyState,
  ErrorSummary,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  Tag,
  useCan,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { lookUpCases } from '../contracts/index.ts';
import type { LookUp } from '../contracts/index.ts';
import { lastField, naming } from './forms.ts';
import { CaseSections, Gate, RowButton, TextBox } from './Page.tsx';
import { casePath, CASES_PATH } from './paths.ts';
import { useStepUp } from './useStepUp.tsx';
import { counted, stateWords } from './words.ts';

type Match = LookUp['cases'][number];

function Matches({ found, onOpen }: { found: LookUp; onOpen: ((match: Match) => void) | null }) {
  if (found.cases.length === 0) {
    return (
      <EmptyState title="No restricted case matches">
        <p>
          Check the spelling, or try the reference. A case that is not restricted is in the list of
          all cases instead.
        </p>
      </EmptyState>
    );
  }
  const columns: readonly Column<Match>[] = [
    { key: 'reference', header: 'Reference', rowHeader: true, cell: (row) => row.reference },
    {
      key: 'service',
      header: 'Service',
      cell: (row) => (
        <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
          {row.service}
        </span>
      ),
    },
    {
      key: 'state',
      header: 'Status',
      cell: (row) => <Tag tone={stateWords[row.state].tone}>{stateWords[row.state].label}</Tag>,
    },
    ...(onOpen === null
      ? []
      : [
          {
            key: 'open',
            header: 'Emergency',
            cell: (row: Match) => (
              <RowButton
                label="Open"
                target={row.reference}
                onClick={() => {
                  onOpen(row);
                }}
              />
            ),
          },
        ]),
  ];
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="text-body text-muted">
        {`${counted(found.cases.length, 'restricted case matches', 'restricted cases match')}. That you asked is on each case's record.`}
      </p>
      <DataTable
        caption="Restricted cases that match"
        captionHidden
        columns={columns}
        rows={found.cases}
        rowKey={(row) => row.id}
      />
    </div>
  );
}

function LookUpForm() {
  const navigate = useNavigate();
  const stepUp = useStepUp();
  const mayOpen = useCan('platform.break_glass.use');
  const [by, setBy] = useState('name');
  const [reference, setReference] = useState('');
  const [name, setName] = useState('');
  const [bornOn, setBornOn] = useState<string | null>(null);
  const [found, setFound] = useState<LookUp | null>(null);
  const [opening, setOpening] = useState<Match | null>(null);

  const form = useSubmit(
    ['reference', 'name', 'bornOn'],
    naming(
      (field) => (lastField(field) === 'reference' && by === 'name' ? 'name' : lastField(field)),
      async () => {
        const answer = await stepUp.run(() =>
          call(lookUpCases, {
            body:
              by === 'name'
                ? { reference: '', name, bornOn }
                : { reference, name: '', bornOn: null },
          }),
        );
        if (answer !== null) setFound(answer);
      },
    ),
  );

  return (
    <>
      <Panel title="Look for a case">
        <form noValidate onSubmit={form.onSubmit} className="flex max-w-xl flex-col gap-4">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <RadioGroup
            legend="What do you have?"
            name="by"
            value={by}
            onValueChange={(next) => {
              setBy(next);
              setFound(null);
            }}
            options={[
              { value: 'name', label: 'Their name' },
              { value: 'reference', label: 'A case reference' },
            ]}
          />
          {by === 'name' ? (
            <>
              <TextBox
                id="name"
                label="First and family name"
                hint="The whole of both names, as they would be written on a case. Part of a name finds nothing."
                value={name}
                error={form.errorFor('name')}
                onChange={setName}
              />
              <DateInput
                id="bornOn"
                legend="Date of birth (optional)"
                value={bornOn}
                error={form.errorFor('bornOn')}
                onChange={setBornOn}
              />
            </>
          ) : (
            <TextBox
              id="reference"
              label="Reference"
              hint="Such as K7F-2QM."
              value={reference}
              error={form.errorFor('reference')}
              onChange={setReference}
            />
          )}
          <div>
            <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
              Look
            </Button>
          </div>
        </form>
      </Panel>
      {found !== null && <Matches found={found} onOpen={mayOpen ? setOpening : null} />}
      {opening !== null && (
        <BreakGlassDialog
          open
          paused={stepUp.asking}
          onOpenChange={(open) => {
            if (!open) setOpening(null);
          }}
          onOpen={(values) =>
            stepUp.run(() =>
              call(openBreakGlass, {
                body: { recordType: 'cases.case', recordId: opening.id, ...values },
              }),
            )
          }
          onContinue={() => {
            navigate(casePath(opening.id));
          }}
        />
      )}
      {stepUp.dialog}
    </>
  );
}

export default function LookUpPage() {
  return (
    <Gate permission="cases.records.restrict" title="Find a restricted case">
      <PageHeader
        breadcrumbs={[
          { label: 'Case Management', to: CASES_PATH },
          { label: 'Find a restricted case' },
        ]}
        title="Find a restricted case"
        description="For when you are worried about someone and need to know whether your organisation is already working with them."
      >
        <CaseSections />
      </PageHeader>
      <Notice icon="lock" title="Asking is recorded">
        <p>
          You are told whether there is a case and which service has it, and nothing else. To read
          it, speak to that service first. If it cannot wait, open the case for an hour and say why.
          An administrator is told, and someone else checks your reason afterwards.
        </p>
      </Notice>
      <LookUpForm />
    </Gate>
  );
}
