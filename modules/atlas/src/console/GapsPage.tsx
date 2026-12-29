// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Link,
  PageHeader,
  Select,
  Tag,
  useCan,
  useLoad,
  useLocation,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { gapStates, regionName } from '../contracts/index.ts';
import type { GapSummary } from '../contracts/index.ts';
import { NoteGapDialog } from './GapDialogs.tsx';
import { loadGaps, loadOverview } from './loaders.ts';
import { Gate, LinkButton, More, None } from './Page.tsx';
import { ATLAS_PATH, COMPARE_PATH, gapPath, GAPS_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { usePages } from './usePages.ts';
import { formatDay } from './words.ts';

const stateWords = {
  open: 'Open',
  due: 'Time to look again',
  mine: 'Given to me',
  closed: 'Finished',
} as const satisfies Record<(typeof gapStates)[number], string>;

const columns: readonly Column<GapSummary>[] = [
  {
    key: 'title',
    header: 'Gap',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">
        <Link to={gapPath(row.id)}>{row.title}</Link>
      </span>
    ),
  },
  {
    key: 'place',
    header: 'Place',
    cell: (row) => (row.place === null ? 'Anywhere' : regionName(row.place)),
  },
  { key: 'theme', header: 'Theme', cell: (row) => row.theme?.name ?? 'Any theme' },
  {
    key: 'stage',
    header: 'Stage',
    cell: (row) => <Tag tone={row.stage.closes ? 'neutral' : 'info'}>{row.stage.name}</Tag>,
  },
  {
    key: 'owner',
    header: 'Looked after by',
    cell: (row) =>
      row.owner === null ? <None words="Nobody yet" /> : (row.owner.name ?? 'Someone who has left'),
  },
  {
    key: 'review',
    header: 'Look again',
    cell: (row) =>
      row.reviewOn === null ? (
        <None words="No date" />
      ) : row.reviewDue ? (
        <Tag tone="warning">{formatDay(row.reviewOn)}, due</Tag>
      ) : (
        formatDay(row.reviewOn)
      ),
  },
];

/** The years a new gap starts from are the overview's own. */
function NoteFromHere({ onClose }: { onClose: () => void }) {
  const { state } = useLoad(loadOverview);
  const navigate = useNavigate();
  if (state.status !== 'ready') return null;
  return (
    <NoteGapDialog
      from={state.value.from}
      to={state.value.to}
      onClose={onClose}
      onNoted={(gap) => {
        navigate(gapPath(gap.id));
      }}
    />
  );
}

function Page() {
  const manage = useCan('atlas.gaps.manage');
  const navigate = useNavigate();
  const { search } = useLocation();
  const asked = new URLSearchParams(search).get('show');
  const show = gapStates.find((known) => known === asked) ?? 'open';
  const [noting, setNoting] = useState(false);
  const { state, items, more, retry } = usePages(loadGaps, show);
  const note = manage && (
    <Button
      variant="primary"
      onClick={() => {
        setNoting(true);
      }}
    >
      Note a gap
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Gaps"
        description="Places and causes you think too few funders reach, and what you are doing about each."
        breadcrumbs={[{ label: 'Funding Map', to: ATLAS_PATH }, { label: 'Gaps' }]}
        actions={note}
      >
        <SectionNav />
      </PageHeader>
      <FormField id="state" label="Show">
        <Select
          className="max-w-60"
          value={show}
          onChange={(event) => {
            const { value } = event.currentTarget;
            navigate(value === 'open' ? GAPS_PATH : `${GAPS_PATH}?show=${value}`, {
              replace: true,
            });
          }}
        >
          {gapStates.map((value) => (
            <option key={value} value={value}>
              {stateWords[value]}
            </option>
          ))}
        </Select>
      </FormField>
      <WhenLoaded state={state} label="Loading gaps" retry={retry}>
        {() =>
          items.length === 0 && show === 'open' ? (
            <EmptyState
              title="No open gaps"
              action={<LinkButton to={COMPARE_PATH}>Compare places and causes</LinkButton>}
            >
              <p>
                Compare places and causes to see where few funders give, then note what you find.
              </p>
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-4">
              <DataTable
                caption="Gaps noted"
                captionHidden
                columns={columns}
                rows={items}
                rowKey={(row) => row.id}
                empty="None to show."
              />
              {more !== null && (
                <More pending={more.pending} problem={more.problem} onMore={more.read} />
              )}
            </div>
          )
        }
      </WhenLoaded>
      {noting && (
        <NoteFromHere
          onClose={() => {
            setNoting(false);
          }}
        />
      )}
    </>
  );
}

export default function GapsPage() {
  return (
    <Gate permission="atlas.map.read" title="Gaps">
      <Page />
    </Gate>
  );
}
