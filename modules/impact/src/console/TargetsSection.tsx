// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Select,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { createTarget, removeTarget, updateTarget } from '../contracts/index.ts';
import type { Framework, ProgrammeChoiceList, Target } from '../contracts/index.ts';
import { figureIn, periodProblems, plainFigure, refuse } from './forms.ts';
import { FormDialog, None, RemoveDialog, RowButton, Section } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { figureLabel, figureText, formatFigure, formatPeriod, scopeWords } from './words.ts';

type Programmes = ProgrammeChoiceList['programmes'];

const FIELDS = ['indicatorId', 'programmeId', 'periodStart', 'periodEnd', 'baseline', 'target'];

/** Adds a target or, given one, changes its figures. Its indicator, period and scope stay as they were. */
function TargetDialog({
  framework,
  programmes,
  target,
  onClose,
  onSaved,
}: {
  framework: Framework;
  programmes: Programmes;
  target?: Target;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [indicatorId, setIndicatorId] = useState(target?.indicatorId ?? '');
  const [programmeId, setProgrammeId] = useState('');
  const [periodStart, setPeriodStart] = useState(target?.periodStart ?? '');
  const [periodEnd, setPeriodEnd] = useState(target?.periodEnd ?? '');
  const indicator = framework.indicators[indicatorId];
  const [baseline, setBaseline] = useState(
    target?.baseline === undefined || target.baseline === null || indicator === undefined
      ? ''
      : figureText(indicator, target.baseline),
  );
  const [figure, setFigure] = useState(
    target === undefined || indicator === undefined ? '' : figureText(indicator, target.target),
  );

  const opened = useOpened(target ?? { updatedAt: null });
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const problems: FieldProblem[] = [];
      if (indicator === undefined) {
        problems.push({ field: 'indicatorId', message: 'Choose an indicator.' });
      }
      if (target === undefined) problems.push(...periodProblems(periodStart, periodEnd));
      const measure = indicator ?? plainFigure;
      const goal = figureIn('target', measure, figure, problems);
      const start =
        baseline.trim() === '' ? null : figureIn('baseline', measure, baseline, problems);
      refuse(problems);
      if (target === undefined) {
        await call(createTarget, {
          body: {
            frameworkId: framework.id,
            indicatorId,
            programmeId: programmeId === '' ? null : programmeId,
            periodStart,
            periodEnd,
            baseline: start,
            target: goal,
          },
        });
      } else {
        await opened((options) =>
          call(
            updateTarget,
            { params: { targetId: target.id }, body: { baseline: start, target: goal } },
            options,
          ),
        );
      }
      onSaved();
    }),
  );

  return (
    <FormDialog
      title={target === undefined ? 'Set a target' : 'Change target'}
      description={
        target === undefined
          ? 'A target is the figure you aim for over a period.'
          : `${indicator?.name ?? ''}, ${formatPeriod(target.periodStart, target.periodEnd)}, ${scopeWords(target.programmeId, programmes)}`
      }
      submit={target === undefined ? 'Set target' : 'Save target'}
      form={form}
      onClose={onClose}
    >
      {target === undefined && (
        <>
          <FormField id="indicatorId" label="Indicator" error={form.errorFor('indicatorId')}>
            <Select
              value={indicatorId}
              onChange={(event) => {
                setIndicatorId(event.currentTarget.value);
              }}
            >
              <option value="">Choose an indicator</option>
              {Object.entries(framework.indicators).map(([id, { name }]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </FormField>
          {programmes.length > 0 && (
            <FormField
              id="programmeId"
              label="Applies to"
              hint="A target for one programme counts only results recorded for that programme."
              error={form.errorFor('programmeId')}
            >
              <Select
                value={programmeId}
                onChange={(event) => {
                  setProgrammeId(event.currentTarget.value);
                }}
              >
                <option value="">All programmes</option>
                {programmes.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="periodStart" label="Period starts" error={form.errorFor('periodStart')}>
              <Input
                type="date"
                value={periodStart}
                onChange={(event) => {
                  setPeriodStart(event.currentTarget.value);
                }}
              />
            </FormField>
            <FormField id="periodEnd" label="Period ends" error={form.errorFor('periodEnd')}>
              <Input
                type="date"
                value={periodEnd}
                onChange={(event) => {
                  setPeriodEnd(event.currentTarget.value);
                }}
              />
            </FormField>
          </div>
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="target"
          label={figureLabel('Target', indicator)}
          error={form.errorFor('target')}
        >
          <Input
            inputMode="decimal"
            autoComplete="off"
            value={figure}
            onChange={(event) => {
              setFigure(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id="baseline"
          label={figureLabel('Baseline', indicator)}
          optional
          hint="Where you started, for measuring progress."
          error={form.errorFor('baseline')}
        >
          <Input
            inputMode="decimal"
            autoComplete="off"
            value={baseline}
            onChange={(event) => {
              setBaseline(event.currentTarget.value);
            }}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}

type Open = { kind: 'new' } | { kind: 'change' | 'remove'; target: Target } | null;

/** A framework's targets, with a way to set, change and remove them for a member who may. */
export function TargetsSection({
  framework,
  programmes,
  targets,
  canChange,
  reload,
}: {
  framework: Framework;
  programmes: Programmes;
  targets: readonly Target[];
  canChange: boolean;
  reload: () => Promise<void>;
}) {
  const [open, setOpen] = useState<Open>(null);
  const close = () => {
    setOpen(null);
  };
  const saved = () => {
    close();
    return reload();
  };

  const nameOf = (target: Target) => framework.indicators[target.indicatorId]?.name ?? '';
  const columns: readonly Column<Target>[] = [
    {
      key: 'indicator',
      header: 'Indicator',
      rowHeader: true,
      // A long name and a long period wrap, so the buttons at the end stay on the page.
      cell: (target) => (
        <span className="block max-w-72 min-w-48 wrap-anywhere whitespace-normal">
          {nameOf(target)}
        </span>
      ),
    },
    {
      key: 'period',
      header: 'Period',
      cell: ({ periodStart, periodEnd }) => (
        <span className="block max-w-56 min-w-32 wrap-anywhere whitespace-normal">
          {formatPeriod(periodStart, periodEnd)}
        </span>
      ),
    },
    {
      key: 'baseline',
      header: 'Baseline',
      align: 'end',
      cell: (row) => {
        const indicator = framework.indicators[row.indicatorId];
        return row.baseline === null || indicator === undefined ? (
          <None />
        ) : (
          formatFigure(indicator, row.baseline)
        );
      },
    },
    {
      key: 'target',
      header: 'Target',
      align: 'end',
      cell: (row) => {
        const indicator = framework.indicators[row.indicatorId];
        return indicator === undefined ? row.target : formatFigure(indicator, row.target);
      },
    },
    {
      key: 'scope',
      header: 'Applies to',
      cell: (row) => scopeWords(row.programmeId, programmes),
    },
    ...(canChange
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            cell: (row: Target) => {
              const name = `target for ${nameOf(row)}, ${formatPeriod(row.periodStart, row.periodEnd)}, ${scopeWords(row.programmeId, programmes)}`;
              return (
                <span className="flex gap-1">
                  <RowButton
                    label="Change"
                    target={name}
                    onClick={() => {
                      setOpen({ kind: 'change', target: row });
                    }}
                  />
                  <RowButton
                    label="Remove"
                    target={name}
                    onClick={() => {
                      setOpen({ kind: 'remove', target: row });
                    }}
                  />
                </span>
              );
            },
          },
        ]
      : []),
  ];

  const hasIndicators = Object.keys(framework.indicators).length > 0;
  return (
    <Section
      title="Targets"
      action={
        canChange &&
        hasIndicators && (
          <Button
            onClick={() => {
              setOpen({ kind: 'new' });
            }}
          >
            Set a target
          </Button>
        )
      }
    >
      {targets.length === 0 ? (
        <EmptyState title="No targets yet">
          <p>
            {hasIndicators
              ? canChange
                ? 'Set a target for an indicator over a period, then record results to see progress towards it.'
                : 'Targets appear here once someone who sets up outcomes adds them.'
              : 'Add an indicator to the framework first. Then you can set targets for it.'}
          </p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Targets by indicator"
          captionHidden
          columns={columns}
          rows={targets}
          rowKey={(row) => row.id}
        />
      )}
      {open?.kind === 'new' && (
        <TargetDialog
          framework={framework}
          programmes={programmes}
          onClose={close}
          onSaved={() => void saved()}
        />
      )}
      {open?.kind === 'change' && (
        <TargetDialog
          framework={framework}
          programmes={programmes}
          target={open.target}
          onClose={close}
          onSaved={() => void saved()}
        />
      )}
      {open?.kind === 'remove' && (
        <RemoveDialog
          title="Remove this target?"
          description={`${nameOf(open.target)}, ${formatPeriod(open.target.periodStart, open.target.periodEnd)}, ${scopeWords(open.target.programmeId, programmes)}. Results you have recorded stay.`}
          submit="Remove target"
          onClose={close}
          action={async () => {
            await call(removeTarget, { params: { targetId: open.target.id } });
            await saved();
          }}
        />
      )}
    </Section>
  );
}
