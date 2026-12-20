// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, FormField, Input, Select, useLoad } from '@pixel-scientists/ui';
import { useId, useState } from 'react';
import type { ChangeEvent } from 'react';

import { eligibilityOutcomes, outcomeIds, submissionStatuses } from '../../contracts/index.ts';
import type { ProgrammeList, SubmissionQuery } from '../../contracts/index.ts';
import { useOutcomeWord } from '../wording.ts';
import { loadStages } from './loaders.ts';
import { filtersInUse, isFiltered, statusChange, statusChoiceOf } from './query.ts';
import type { FilterChange, StatusChoice } from './query.ts';

interface FiltersProps {
  query: SubmissionQuery;
  /** Null while they load, when the fields are there but cannot be changed yet, so the page does not move when they arrive. */
  programmes: ProgrammeList['programmes'] | null;
  onChange: (change: FilterChange) => void;
  onClear: () => void;
}

const noChange = () => undefined;

/** A change from a select: the chosen value, or nothing for "Any". */
const valueOf = (event: ChangeEvent<HTMLSelectElement>) => event.currentTarget.value || undefined;

interface StageFieldProps {
  value: string | undefined;
  onChange: (event: ChangeEvent<HTMLSelectElement>) => void;
}

/** The stage select: disabled, with the reason in its only option, while there are no stages to choose. */
function StageField({
  stages,
  note,
  value,
  onChange,
}: StageFieldProps & { stages: readonly { id: string; name: string }[]; note: string | null }) {
  return (
    <FormField label="Stage">
      <Select value={value ?? ''} disabled={note !== null} onChange={onChange}>
        <option value="">{note ?? 'Any'}</option>
        {stages.map((stage) => (
          <option key={stage.id} value={stage.id}>
            {stage.name}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

function RoundStages({ roundId, ...field }: StageFieldProps & { roundId: string }) {
  const { state } = useLoad(loadStages, roundId);
  const note =
    state.status === 'failed'
      ? 'Stages did not load'
      : state.status === 'loading'
        ? 'Loading stages'
        : null;
  return (
    <StageField
      stages={state.status === 'ready' ? state.value.stages : []}
      note={note}
      {...field}
    />
  );
}

/** The list's filters. Each change goes in the address, so Back brings the earlier filters back. */
export function Filters({ query, programmes, onChange, onClear }: FiltersProps) {
  const outcomeWord = useOutcomeWord();
  const formId = useId();
  // On a phone the filters fold behind a button, so the list starts on the first screen.
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState(query.q ?? '');
  const loaded = programmes ?? [];
  const rounds = loaded.filter(
    ({ id }) => query.programmeId === undefined || id === query.programmeId,
  );
  const inUse = filtersInUse(query);
  return (
    <div className="flex flex-col gap-3">
      <Button
        variant="secondary"
        className="self-start sm:hidden"
        aria-expanded={open}
        aria-controls={formId}
        onClick={() => {
          setOpen((shown) => !shown);
        }}
      >
        {inUse === 0 ? 'Filters' : `Filters (${String(inUse)} in use)`}
      </Button>
      <form
        id={formId}
        role="search"
        aria-label="Filter submissions"
        onSubmit={(event) => {
          event.preventDefault();
          onChange({ q: words.trim() === '' ? undefined : words.trim() });
        }}
        className={`${open ? 'grid' : 'hidden sm:grid'} items-end gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-[repeat(6,minmax(0,1fr))_auto]`}
      >
        <div className="flex items-end gap-2 sm:col-span-2 xl:col-span-full">
          <FormField
            label="Search"
            hint="An applicant's name, a charity or company number, or a reference from an import"
            className="min-w-0 flex-1"
          >
            <Input
              type="search"
              value={words}
              onChange={(event) => {
                setWords(event.currentTarget.value);
              }}
            />
          </FormField>
          <Button type="submit">Search</Button>
        </div>
        {(programmes === null || programmes.length > 0) && (
          <>
            <FormField label="Programme">
              <Select
                disabled={programmes === null}
                value={query.programmeId ?? ''}
                onChange={(event) => {
                  onChange({ programmeId: valueOf(event) });
                }}
              >
                <option value="">Any</option>
                {loaded.map((programme) => (
                  <option key={programme.id} value={programme.id}>
                    {programme.title}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Round">
              <Select
                disabled={programmes === null}
                value={query.roundId ?? ''}
                onChange={(event) => {
                  onChange({ roundId: valueOf(event) });
                }}
              >
                <option value="">Any</option>
                {rounds.map((programme) => (
                  <optgroup key={programme.id} label={programme.title}>
                    {programme.rounds.map((round) => (
                      <option key={round.id} value={round.id}>
                        {round.title}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </FormField>
            {query.roundId === undefined ? (
              <StageField stages={[]} note="Pick a round" value={undefined} onChange={noChange} />
            ) : (
              <RoundStages
                key={query.roundId}
                roundId={query.roundId}
                value={query.stageId}
                onChange={(event) => {
                  onChange({ stageId: valueOf(event) });
                }}
              />
            )}
          </>
        )}
        <FormField label="Status">
          <Select
            value={statusChoiceOf(query)}
            onChange={(event) => {
              onChange(statusChange(event.currentTarget.value as StatusChoice));
            }}
          >
            <option value="">Any</option>
            <option value="submitted">{submissionStatuses.submitted}</option>
            {outcomeIds.map((outcome) => (
              <option key={outcome} value={outcome}>
                {outcomeWord(outcome)}
              </option>
            ))}
            <option value="withdrawn">{submissionStatuses.withdrawn}</option>
          </Select>
        </FormField>
        <FormField label="Eligibility">
          <Select
            value={query.eligibility ?? ''}
            onChange={(event) => {
              onChange({ eligibility: valueOf(event) });
            }}
          >
            <option value="">Any</option>
            {Object.entries(eligibilityOutcomes).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Late">
          <Select
            value={query.late === undefined ? '' : String(query.late)}
            onChange={(event) => {
              onChange({ late: valueOf(event) });
            }}
          >
            <option value="">Any</option>
            <option value="true">Late only</option>
            <option value="false">On time only</option>
          </Select>
        </FormField>
        {isFiltered(query) && (
          <Button
            variant="quiet"
            onClick={() => {
              setWords('');
              onClear();
            }}
          >
            Clear filters
          </Button>
        )}
      </form>
    </div>
  );
}
