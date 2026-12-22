// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every place against every theme, to spot what nobody funds. A cell leads
// to its grants where there are any and to noting a gap where there are few.

import {
  cx,
  Link,
  PageHeader,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { mapPlaceCodes, mapPlaces } from '../contracts/index.ts';
import type { GapCell, GapGrid } from '../contracts/index.ts';
import { YearChoices } from './Choices.tsx';
import { Credits } from './Credits.tsx';
import { NoteGapDialog } from './GapDialogs.tsx';
import { loadGrid } from './loaders.ts';
import { Gate, LinkButton } from './Page.tsx';
import { ATLAS_PATH, gapPath, GRANTS_PATH, THEMES_PATH, withChoices } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { useChoices } from './useChoices.ts';
import { count, number, shortMoney, span } from './words.ts';

function Cell({
  cell,
  grid,
  theme,
  onNote,
}: {
  cell: GapCell | undefined;
  grid: GapGrid;
  theme: string;
  onNote: ((cell: GapCell) => void) | null;
}) {
  if (cell === undefined) return null;
  const place = mapPlaces[cell.place as keyof typeof mapPlaces].name;
  const about = `${theme}, ${place}`;
  const thin = cell.grants <= grid.few;
  const link = 'inline-flex min-h-6 min-w-6 items-center justify-end text-ink underline-offset-4';
  return (
    <span className="flex flex-col items-end gap-0.5">
      {cell.grants === 0 ? (
        <span className="tabular-nums">0</span>
      ) : (
        <Link
          to={withChoices(GRANTS_PATH, {
            place: cell.place as GapGrid['cells'][number]['place'] & keyof typeof mapPlaces,
            theme: cell.themeId,
            from: grid.from.year,
            to: grid.to.year,
          })}
          className={cx(link, 'tabular-nums')}
        >
          {number(cell.grants)}
          <span className="sr-only"> grants: {about}</span>
        </Link>
      )}
      {cell.grants > 0 && (
        <span className="text-xs text-muted">{shortMoney(cell.amountMinor, grid.currency)}</span>
      )}
      {cell.ownGrants > 0 && (
        <span className="text-xs text-muted">{number(cell.ownGrants)} ours</span>
      )}
      {cell.gapId !== null ? (
        <Link to={gapPath(cell.gapId)} className={cx(link, 'text-xs')}>
          Noted<span className="sr-only">: {about}</span>
        </Link>
      ) : (
        thin &&
        onNote !== null && (
          <button
            type="button"
            className={cx(link, 'text-xs underline')}
            onClick={() => {
              onNote(cell);
            }}
          >
            Note it<span className="sr-only">: {about}</span>
          </button>
        )
      )}
    </span>
  );
}

function Grid({ grid, onNote }: { grid: GapGrid; onNote: ((cell: GapCell) => void) | null }) {
  const cells = new Map(grid.cells.map((cell) => [`${cell.place} ${cell.themeId}`, cell]));
  return (
    <div
      role="region"
      aria-label="Grants for each theme in each place"
      tabIndex={0}
      className="relative overflow-x-auto rounded-lg border border-divider bg-surface focus-visible:outline-2 focus-visible:outline-focus"
    >
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">
          Others&rsquo; grants for each theme in each place, {span(grid.from, grid.to)}
        </caption>
        <thead>
          <tr className="border-b border-divider">
            <th
              scope="col"
              className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-medium"
            >
              Theme
            </th>
            {mapPlaceCodes.map((place) => (
              <th
                key={place}
                scope="col"
                className="min-w-16 px-1.5 py-2 text-right align-bottom text-xs font-medium text-ink"
              >
                {mapPlaces[place].short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.themes.map(({ id, name }) => (
            <tr key={id} className="border-b border-divider last:border-b-0">
              <th
                scope="row"
                className="sticky left-0 z-10 w-32 max-w-32 min-w-32 bg-surface px-3 py-2 text-left font-medium text-ink"
              >
                {name}
              </th>
              {mapPlaceCodes.map((place) => {
                const cell = cells.get(`${place} ${id}`);
                const thin = cell !== undefined && cell.grants <= grid.few;
                return (
                  <td
                    key={place}
                    className={cx(
                      'px-1.5 py-2 text-right align-top text-ink',
                      thin && 'bg-warning-soft',
                    )}
                  >
                    <Cell cell={cell} grid={grid} theme={name} onNote={onNote} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Loaded({ grid }: { grid: GapGrid }) {
  const { change } = useChoices();
  const navigate = useNavigate();
  const manage = useCan('atlas.gaps.manage');
  const [noting, setNoting] = useState<GapCell | null>(null);
  const thin = grid.cells.filter(({ grants }) => grants <= grid.few);
  const noted = thin.filter(({ gapId }) => gapId !== null).length;
  if (grid.themes.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-body text-ink">
          There are no themes to compare yet. Add the causes you care about, with the words that
          mark them.
        </p>
        <LinkButton to={THEMES_PATH}>Go to themes</LinkButton>
      </div>
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-end gap-4">
        <YearChoices from={grid.from} to={grid.to} change={change} />
      </div>
      <p className="max-w-prose text-body text-ink">
        {count(thin.length, 'pair')} of place and theme {thin.length === 1 ? 'has' : 'have'}{' '}
        {grid.few === 0 ? 'no grants' : `${number(grid.few)} grants or fewer`} from other funders,{' '}
        {span(grid.from, grid.to)}, and {number(noted)} of them {noted === 1 ? 'is' : 'are'} noted.
        They are shaded. A low count can also mean a funder there does not publish its grants, so
        check before you act on one.
      </p>
      <Grid grid={grid} onNote={manage ? setNoting : null} />
      <Credits credits={grid.credits} />
      {noting !== null && (
        <NoteGapDialog
          place={noting.place}
          themeId={noting.themeId}
          from={grid.from}
          to={grid.to}
          onClose={() => {
            setNoting(null);
          }}
          onNoted={(gap) => {
            navigate(gapPath(gap.id));
          }}
        />
      )}
    </>
  );
}

function Page() {
  const { search } = useChoices();
  const { state, retry } = useLoad(loadGrid, search);
  return (
    <>
      <PageHeader
        title="Places and causes"
        description="Every theme against every nation and region, so you can see where few funders give."
        breadcrumbs={[{ label: 'Funding Map', to: ATLAS_PATH }, { label: 'Places and causes' }]}
      />
      <SectionNav current="compare" />
      <WhenLoaded state={state} label="Loading places and causes" retry={retry}>
        {(grid) => <Loaded grid={grid} />}
      </WhenLoaded>
    </>
  );
}

export default function ComparePage() {
  return (
    <Gate permission="atlas.map.read" title="Places and causes">
      <Page />
    </Gate>
  );
}
