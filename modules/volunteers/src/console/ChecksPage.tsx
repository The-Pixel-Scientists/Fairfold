// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every reference, check, training and agreement across volunteers: what is
// missing, asked for, lapsing or lapsed. Reminder emails link here.

import { EmptyState, PageHeader, Stats, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import type { Settings } from '../contracts/index.ts';
import { anId, FilterSelect, oneOf, useFilters } from './filters.tsx';
import { loadSettings, pageOfEvidence } from './loaders.ts';
import { usePaged } from './paged.ts';
import { PagedTable } from './PagedTable.tsx';
import { Gate } from './Page.tsx';
import { SectionNav } from './SectionNav.tsx';
import { evidenceColumns } from './tables.tsx';
import { count, evidenceStateWords } from './words.ts';

const states = ['lapsed', 'soon', 'missing', 'asked', 'good'] as const;
const known = { state: oneOf(states), requirement: anId };

function List({ settings }: { settings: Settings }) {
  const [filters, change] = useFilters(known);
  const paged = usePaged(pageOfEvidence, JSON.stringify(filters));
  const counts = paged.first?.counts;
  return (
    <div className="flex flex-col gap-4">
      {counts !== undefined && (
        <Stats
          label="References and checks"
          items={[
            { label: 'Lapsed', value: count(counts.lapsed) },
            {
              label: 'Lapse soon',
              value: count(counts.soon),
              detail: `Within ${count(settings.rules.remindDays)} days`,
            },
            { label: 'Not asked for yet', value: count(counts.missing) },
            { label: 'Asked for', value: count(counts.asked) },
            { label: 'Seen and good', value: count(counts.good) },
          ]}
        />
      )}
      <div className="flex flex-wrap gap-4">
        <FilterSelect
          label="Where it stands"
          all="Everything"
          value={filters.state}
          options={states.map((state) => ({
            value: state,
            label: evidenceStateWords[state].label,
          }))}
          onChange={(state) => {
            change({ state });
          }}
        />
        <FilterSelect
          label="What is asked for"
          all="All of them"
          value={filters.requirement}
          options={settings.requirements.map(({ id, name }) => ({ value: id, label: name }))}
          onChange={(requirement) => {
            change({ requirement });
          }}
        />
      </div>
      <PagedTable
        paged={paged}
        label="Loading references and checks"
        caption="References, checks, training and agreements, what lapses first at the top"
        columns={evidenceColumns}
        rowKey={(row) => row.id ?? `${row.volunteerId}:${row.requirement.id}`}
        empty={
          Object.keys(filters).length > 0 ? (
            <p className="text-body text-muted">Nothing matches.</p>
          ) : (
            <EmptyState title="Nothing asked for or seen yet">
              <p>
                Choose what each role asks for on the role’s page. Then what each volunteer still
                needs to show appears here.
              </p>
            </EmptyState>
          )
        }
      />
    </div>
  );
}

function Body() {
  const { state, retry } = useLoad(loadSettings);
  return (
    <WhenLoaded state={state} label="Loading references and checks" retry={retry}>
      {(settings) => <List settings={settings} />}
    </WhenLoaded>
  );
}

export default function ChecksPage() {
  return (
    <Gate permission="volunteers.records.read" title="References and checks">
      <PageHeader
        title="References and checks"
        description="What your roles ask for and what has been seen. Fairfold records that a check was seen, never the certificate or what it says."
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
