// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The row of choices over the map and its lists. Every page takes the same
// ones, so a view carries from one to the next.

import { Button, FormField, Select, useLoad } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { mapPlaces, PLACE_UNKNOWN, regionCodes, regionName, sizeName } from '../contracts/index.ts';
import type { MapView } from '../contracts/index.ts';
import { loadFunder, loadSettings, loadThemes } from './loaders.ts';

async function loadLists() {
  const [{ themes }, settings] = await Promise.all([loadThemes(), loadSettings()]);
  return { themes, settings };
}

export interface NamedYear {
  readonly year: number;
  readonly name: string;
}

/** The years to choose from, newest first, named the way `example` is. */
export function yearsToChoose(example: NamedYear, latest: number): NamedYear[] {
  const split = example.name.includes('/');
  return Array.from({ length: 20 }, (_, back) => {
    const year = latest - back;
    return {
      year,
      name: split ? `${String(year)}/${String((year + 1) % 100).padStart(2, '0')}` : String(year),
    };
  });
}

function Choice({
  id,
  label,
  value,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string | number | undefined;
  onChange: (value: string | undefined) => void;
  children: ReactNode;
}) {
  return (
    <FormField id={id} label={label} className="min-w-0 basis-40 grow sm:max-w-60">
      <Select
        value={value === undefined ? '' : String(value)}
        onChange={(event) => {
          const { value: chosen } = event.currentTarget;
          onChange(chosen === '' ? undefined : chosen);
        }}
      >
        {children}
      </Select>
    </FormField>
  );
}

export function YearChoices({
  from,
  to,
  change,
}: {
  from: NamedYear;
  to: NamedYear;
  change: (change: Partial<MapView>) => void;
}) {
  const years = yearsToChoose(to, Math.max(to.year, new Date().getUTCFullYear()));
  const listed = (chosen: NamedYear) =>
    years.some(({ year }) => year === chosen.year) ? years : [...years, chosen];
  const options = (chosen: NamedYear) =>
    listed(chosen).map(({ year, name }) => (
      <option key={year} value={year}>
        {name}
      </option>
    ));
  return (
    <>
      <Choice
        id="from"
        label="First year"
        value={from.year}
        onChange={(value) => {
          // One year set past the other takes the other with it.
          change({ from: Number(value), to: Math.max(Number(value), to.year) });
        }}
      >
        {options(from)}
      </Choice>
      <Choice
        id="to"
        label="Last year"
        value={to.year}
        onChange={(value) => {
          change({ from: Math.min(from.year, Number(value)), to: Number(value) });
        }}
      >
        {options(to)}
      </Choice>
    </>
  );
}

/** Which funder a view is narrowed to. There are too many for a list, so a funder's own page sets it. */
function ChosenFunder({ funderId, onRemove }: { funderId: string; onRemove: () => void }) {
  const { state } = useLoad(loadFunder, funderId);
  const name = state.status === 'ready' ? state.value.name : 'one funder';
  return (
    <p className="flex flex-wrap items-center gap-3 text-body text-ink">
      <span>
        Only grants from <span className="font-medium">{name}</span>
      </span>
      <Button onClick={onRemove}>Show every funder</Button>
    </p>
  );
}

export function Choices({
  choices,
  change,
  from,
  to,
  children,
}: {
  choices: MapView;
  change: (change: Partial<MapView>) => void;
  from: NamedYear;
  to: NamedYear;
  /** Anything else that narrows the page, such as a search. */
  children?: ReactNode;
}) {
  const { state } = useLoad(loadLists);
  const { themes, settings } =
    state.status === 'ready' ? state.value : { themes: [], settings: null };
  const edges = settings?.sizeEdges ?? [];
  const chosen = [choices.place, choices.theme, choices.funder, choices.size].some(
    (value) => value !== undefined,
  );
  return (
    <div role="group" aria-label="Choose what to show" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        {children}
        <YearChoices from={from} to={to} change={change} />
        <Choice
          id="place"
          label="Place"
          value={choices.place}
          onChange={(value) => {
            change({ place: [...regionCodes, PLACE_UNKNOWN].find((code) => code === value) });
          }}
        >
          <option value="">Everywhere</option>
          <optgroup label="Nations and regions">
            {regionCodes
              .filter((code) => code in mapPlaces)
              .map((code) => (
                <option key={code} value={code}>
                  {regionName(code)}
                </option>
              ))}
          </optgroup>
          <optgroup label="Wider, or not known">
            {[...regionCodes.filter((code) => !(code in mapPlaces)), PLACE_UNKNOWN].map((code) => (
              <option key={code} value={code}>
                {regionName(code)}
              </option>
            ))}
          </optgroup>
        </Choice>
        <Choice
          id="theme"
          label="Theme"
          value={choices.theme}
          onChange={(value) => {
            change({ theme: value });
          }}
        >
          <option value="">Every theme</option>
          {themes
            .filter(({ id, archived }) => !archived || id === choices.theme)
            .map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </Choice>
        <Choice
          id="size"
          label="Size of grant"
          value={choices.size}
          onChange={(value) => {
            change({ size: value === undefined ? undefined : Number(value) });
          }}
        >
          <option value="">Any size</option>
          {settings !== null &&
            Array.from({ length: edges.length + 1 }, (_, size) => (
              <option key={size} value={size}>
                {sizeName(size, edges, settings.currency)}
              </option>
            ))}
        </Choice>
        {chosen && (
          <Button
            onClick={() => {
              change({
                place: undefined,
                theme: undefined,
                funder: undefined,
                size: undefined,
              });
            }}
          >
            Clear choices
          </Button>
        )}
      </div>
      {choices.funder !== undefined && (
        <ChosenFunder
          funderId={choices.funder}
          onRemove={() => {
            change({ funder: undefined });
          }}
        />
      )}
    </div>
  );
}
