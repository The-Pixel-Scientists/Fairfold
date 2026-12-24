// SPDX-License-Identifier: AGPL-3.0-or-later

import { EmptyState, PageHeader, useCan } from '@pixel-scientists/ui';
import {
  FilterSelect,
  LinkButton,
  oneOf,
  PagedTable,
  useFilters,
  usePaged,
} from '@pixel-scientists/ui/tool';

import { pageOfEvents } from './loaders.ts';
import { Gate } from './Page.tsx';
import { NEW_EVENT_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { eventColumns } from './tables.tsx';

const known = { when: oneOf(['past']) };

function List() {
  const manage = useCan('membership.events.manage');
  const [filters, change] = useFilters(known);
  const paged = usePaged(pageOfEvents, JSON.stringify(filters));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <FilterSelect
          label="When"
          all="Coming up"
          value={filters.when}
          options={[{ value: 'past', label: 'Over' }]}
          onChange={(when) => {
            change({ when });
          }}
        />
      </div>
      <PagedTable
        paged={paged}
        label="Loading events"
        caption="Events for members"
        columns={eventColumns(paged.first?.currency ?? 'GBP')}
        rowKey={(row) => row.id}
        empty={
          filters.when === undefined ? (
            <EmptyState
              title="No events yet"
              action={
                manage && (
                  <LinkButton to={NEW_EVENT_PATH} variant="primary">
                    Plan an event
                  </LinkButton>
                )
              }
            >
              <p>Plan one, set what a place costs each grade, and members book on the portal.</p>
            </EmptyState>
          ) : (
            <p className="text-body text-muted">
              {filters.when === 'past' ? 'No event is over yet.' : 'Nothing is coming up.'}
            </p>
          )
        }
      />
    </div>
  );
}

export default function EventsPage() {
  const manage = useCan('membership.events.manage');
  return (
    <Gate permission="membership.records.read" title="Events">
      <PageHeader
        title="Events for members"
        description="Places, what they cost and who came. The same events show in Communications."
        actions={manage && <LinkButton to={NEW_EVENT_PATH}>Plan an event</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <List />
    </Gate>
  );
}
