// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  BulkActionBar,
  Button,
  EmptyState,
  FormField,
  Input,
  PageHeader,
  useCan,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  anId,
  counted,
  FilterSelect,
  LinkButton,
  named,
  oneOf,
  PagedTable,
  useFilters,
  usePaged,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { MAX_BULK, stageKinds } from '../contracts/index.ts';
import type { CandidateSummary, Settings, VacancySummary } from '../contracts/index.ts';
import { MoveDialog } from './CandidateDialogs.tsx';
import { loadCandidateFilters, pageOfCandidates } from './loaders.ts';
import { Gate } from './Page.tsx';
import { NEW_CANDIDATE_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { candidateColumns } from './tables.tsx';
import { candidateName, stageKindWords } from './words.ts';

const known = { standing: oneOf(['open', ...stageKinds]), stage: anId, vacancy: anId };

const nobody: ReadonlySet<string> = new Set();

function List({
  settings,
  vacancies,
}: {
  settings: Settings;
  vacancies: readonly VacancySummary[];
}) {
  const manage = useCan('people.candidates.manage');
  const timeZone = useTenantTimeZone();
  const [filters, change] = useFilters(known);
  const [typed, setTyped] = useState('');
  const [words, setWords] = useState('');
  const [selected, setSelected] = useState(nobody);
  const [moving, setMoving] = useState(false);
  const [said, setSaid] = useState('');
  const key = JSON.stringify({ ...filters, ...(words === '' ? {} : { words }) });
  const paged = usePaged(pageOfCandidates, key);
  const narrow = (next: Parameters<typeof change>[0]) => {
    setSelected(nobody);
    change(next);
  };
  const chosen = paged.items.filter(({ id }) => selected.has(id));
  return (
    <div className="flex flex-col gap-4">
      <form
        role="search"
        aria-label="Candidates"
        className="flex flex-wrap items-end gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setSelected(nobody);
          setWords(typed.trim());
        }}
      >
        <FormField
          id="candidate-name"
          label="Name"
          hint="Leaves out anyone whose name is hidden from you."
          className="min-w-56"
        >
          <Input
            type="search"
            autoComplete="off"
            maxLength={100}
            value={typed}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
              if (event.currentTarget.value === '') setWords('');
            }}
          />
        </FormField>
        <Button type="submit">Search</Button>
        <FilterSelect
          label="Job"
          all="Every job"
          value={filters.vacancy}
          options={vacancies.map(({ id, title }) => ({ value: id, label: title }))}
          onChange={(vacancy) => {
            narrow({ vacancy });
          }}
        />
        <FilterSelect
          label="How far they are"
          all="Everyone"
          value={filters.standing}
          options={[
            { value: 'open', label: 'Still in it' },
            ...stageKinds.map((kind) => ({ value: kind, label: stageKindWords[kind] })),
          ]}
          onChange={(standing) => {
            narrow({ standing });
          }}
        />
        <FilterSelect
          label="Stage"
          all="Every stage"
          value={filters.stage}
          options={named(settings.stages)}
          onChange={(stage) => {
            narrow({ stage });
          }}
        />
      </form>
      <p role="status" className="text-body text-ink empty:hidden">
        {said}
      </p>
      {manage && (
        <BulkActionBar
          count={selected.size}
          noun={{ one: 'candidate', other: 'candidates' }}
          onClear={() => {
            setSelected(nobody);
          }}
        >
          <Button
            disabled={chosen.length === 0 || chosen.length > MAX_BULK}
            onClick={() => {
              setMoving(true);
            }}
          >
            Move to a stage
          </Button>
        </BulkActionBar>
      )}
      <PagedTable
        paged={paged}
        label="Loading candidates"
        caption="Candidates, newest first"
        columns={candidateColumns(timeZone)}
        rowKey={(row) => row.id}
        {...(manage
          ? {
              selection: {
                selected,
                onSelectedChange: setSelected,
                selectable: (row: CandidateSummary) => row.clearedAt === null,
                label: (row: CandidateSummary) =>
                  `Select ${candidateName(row)}, ${row.vacancy.name}`,
              },
            }
          : {})}
        empty={
          words !== '' || Object.keys(filters).length > 0 ? (
            <p className="text-body text-muted">No one matches. Try fewer filters.</p>
          ) : (
            <EmptyState title="No candidates yet">
              <p>
                People who apply on the portal appear here. You can also add someone who applied
                another way.
              </p>
            </EmptyState>
          )
        }
      />
      {moving && (
        <MoveDialog
          candidates={chosen}
          settings={settings}
          onSaved={(moved, stage) => {
            setMoving(false);
            setSelected(nobody);
            setSaid(`${counted(moved, 'candidate', 'candidates')} moved to “${stage}”.`);
            paged.retry();
          }}
          onClose={() => {
            setMoving(false);
          }}
        />
      )}
    </div>
  );
}

function Body() {
  const { state, retry } = useLoad(loadCandidateFilters);
  return (
    <WhenLoaded state={state} label="Loading candidates" retry={retry}>
      {({ settings, vacancies }) => <List settings={settings} vacancies={vacancies} />}
    </WhenLoaded>
  );
}

export default function CandidatesPage() {
  const manage = useCan('people.candidates.manage');
  return (
    <Gate permission="people.candidates.read" title="Candidates">
      <PageHeader
        title="Candidates"
        description="Everyone who has applied, for every job, and where they stand."
        actions={manage && <LinkButton to={NEW_CANDIDATE_PATH}>Add a candidate</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
