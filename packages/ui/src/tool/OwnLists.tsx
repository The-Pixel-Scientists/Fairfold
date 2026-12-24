// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, Panel } from '../index.ts';
import type { UseSubmit } from '../index.ts';
import { Entry, keep, moved, without } from './entries.tsx';
import type { Kept } from './entries.tsx';
import { TextField } from './fields.tsx';

type Item<L extends string> = Kept<Readonly<{ id: string | null; list: L; name: string }>>;

/**
 * An organisation's own lists of names, such as its reasons for leaving, on a
 * settings page: a panel for each. They are saved as one array, in order, so
 * a refused name's box is `lists-3-name` whichever list it is in.
 */
export function OwnLists<L extends string>({
  form,
  lists,
  items,
  max,
  onChange,
}: {
  form: Pick<UseSubmit, 'errorFor'>;
  lists: readonly Readonly<{ list: L; title: string; about: string; add: string }>[];
  items: readonly Item<L>[];
  /** The most names all the lists hold together. */
  max: number;
  onChange: (items: readonly Item<L>[]) => void;
}) {
  return lists.map(({ list, title, about, add }) => {
    const own = items.flatMap((item, index) => (item.list === list ? [{ item, index }] : []));
    return (
      <Panel key={list} title={title}>
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-body text-muted">{about}</p>
          <ol className="flex flex-col divide-y divide-divider border-y border-divider empty:hidden">
            {own.map(({ item, index }, place) => (
              <Entry
                key={item.key}
                name={item.name}
                index={place}
                last={place === own.length - 1}
                onMove={(to) => {
                  onChange(moved(items, index, own[to]?.index ?? index));
                }}
                onRemove={() => {
                  onChange(without(items, index));
                }}
              >
                <div className="min-w-0 grow sm:max-w-sm">
                  <TextField
                    form={form}
                    id={`lists-${String(index)}-name`}
                    label="Name"
                    value={item.name}
                    onChange={(name) => {
                      onChange(items.map((each, at) => (at === index ? { ...each, name } : each)));
                    }}
                  />
                </div>
              </Entry>
            ))}
          </ol>
          {items.length < max && (
            <div>
              <Button
                onClick={() => {
                  onChange([...items, keep({ id: null, list, name: '' })]);
                }}
              >
                {add}
              </Button>
            </div>
          )}
        </div>
      </Panel>
    );
  });
}
