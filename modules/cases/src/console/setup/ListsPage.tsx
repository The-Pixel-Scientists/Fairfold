// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's own words for what a case records. An item already
// used stays with the cases that used it, so it is renamed or put away, and
// only one that was never saved can be taken out.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  FormField,
  Input,
  Notice,
  Panel,
  Tag,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';

import {
  caseListNames,
  getCaseSettings,
  MAX_LIST_ITEMS,
  setCaseSettings,
} from '../../contracts/index.ts';
import type {
  CaseListItem,
  CaseListName,
  CaseSettings,
  CaseSettingsInput,
} from '../../contracts/index.ts';
import { naming } from '../forms.ts';
import { FormDialog } from '../Page.tsx';
import { CASE_SETTINGS_PATH } from '../paths.ts';
import { codeFor } from './codes.ts';
import { SetUp } from './SetUp.tsx';

const loadSettings = () => call(getCaseSettings, {});

/** Keeps what a colleague has changed since the page was opened. */
const saveSettings = keepingOthers<CaseSettings, CaseSettingsInput>({
  load: loadSettings,
  input: ({ lists }) => ({ lists }),
  send: (body, options) => call(setCaseSettings, { body }, options),
});

const listWords: Readonly<Record<CaseListName, { title: string; hint: string }>> = {
  priorities: {
    title: 'Priorities',
    hint: 'How soon someone needs an answer, least urgent first.',
  },
  sources: { title: 'Where referrals come from', hint: 'Counted in the figures.' },
  contactKinds: { title: 'Kinds of contact', hint: 'Chosen on each note.' },
  appointmentKinds: { title: 'Kinds of appointment', hint: 'Chosen when one is booked.' },
  flagKinds: { title: 'Kinds of concern', hint: 'Risks and safeguarding concerns.' },
  documentKinds: { title: 'Kinds of document', hint: 'Chosen when a file is added.' },
  endReasons: { title: 'Why a case ends', hint: 'Counted in the figures.' },
  declineReasons: { title: 'Why a referral is turned down', hint: 'Chosen by whoever decides.' },
};

interface Draft extends CaseListItem {
  /** Stays with the row as it moves, so the box being typed in keeps its focus. */
  key: number;
  isNew: boolean;
}

function ListDialog({
  name,
  settings,
  onSaved,
  onClose,
}: {
  name: CaseListName;
  settings: CaseSettings;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { lists } = settings;
  const next = useRef(lists[name].length);
  const [items, setItems] = useState<Draft[]>(() =>
    lists[name].map((item, key) => ({ ...item, key, isNew: false })),
  );
  const ids = items.map((_, index) => `item-${String(index)}`);
  const form = useSubmit(
    ['list', ...ids],
    naming(
      (field) => {
        const index = /^body\.lists\.\w+\.(\d+)/.exec(field)?.[1];
        return index === undefined ? 'list' : `item-${index}`;
      },
      async () => {
        const codes = lists[name].map(({ code }) => code);
        const list = items.map(({ code, label, inUse, isNew }) => {
          if (!isNew) return { code, label, inUse };
          const made = codeFor(label, codes);
          codes.push(made);
          return { code: made, label, inUse };
        });
        await saveSettings(settings, { lists: { ...lists, [name]: list } });
        onSaved();
      },
    ),
  );
  const change = (index: number, item: Partial<Draft>) => {
    setItems((now) => now.map((one, at) => (at === index ? { ...one, ...item } : one)));
  };
  const move = (index: number, by: -1 | 1) => {
    setItems((now) => {
      const moved = [...now];
      const [item] = moved.splice(index, 1);
      if (item !== undefined) moved.splice(index + by, 0, item);
      return moved;
    });
  };
  const said = (item: Draft, index: number) => item.label || `item ${String(index + 1)}`;
  return (
    <FormDialog
      title={listWords[name].title}
      description="Renaming one renames it on every case. Untick one to stop offering it; cases that use it keep it."
      submit="Save list"
      form={form}
      onClose={onClose}
    >
      {form.errorFor('list') !== undefined && (
        <p id="list" tabIndex={-1} className="font-medium text-danger">
          {form.errorFor('list')}
        </p>
      )}
      <ol role="list" className="flex flex-col divide-y divide-divider">
        {items.map((item, index) => (
          <li key={item.key} className="flex flex-wrap items-end gap-x-3 gap-y-1 py-2">
            <div className="min-w-48 grow">
              <FormField
                id={ids[index] ?? 'item'}
                label={`Item ${String(index + 1)}`}
                error={form.errorFor(ids[index] ?? 'item')}
              >
                <Input
                  value={item.label}
                  onChange={(event) => {
                    change(index, { label: event.currentTarget.value });
                  }}
                />
              </FormField>
            </div>
            <span className="flex flex-wrap items-center">
              {item.isNew ? (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setItems((now) => now.filter((_, at) => at !== index));
                  }}
                >
                  Remove <span className="sr-only">{said(item, index)}</span>
                </Button>
              ) : (
                <Checkbox
                  label="In use"
                  checked={item.inUse}
                  onCheckedChange={(inUse) => {
                    change(index, { inUse });
                  }}
                />
              )}
              <Button
                variant="quiet"
                aria-disabled={index === 0 || undefined}
                onClick={() => {
                  if (index > 0) move(index, -1);
                }}
              >
                Up <span className="sr-only">{said(item, index)}</span>
              </Button>
              <Button
                variant="quiet"
                aria-disabled={index === items.length - 1 || undefined}
                onClick={() => {
                  if (index < items.length - 1) move(index, 1);
                }}
              >
                Down <span className="sr-only">{said(item, index)}</span>
              </Button>
            </span>
          </li>
        ))}
      </ol>
      {items.length < MAX_LIST_ITEMS && (
        <div>
          <Button
            onClick={() => {
              const key = next.current;
              next.current += 1;
              setItems((now) => [...now, { code: '', label: '', inUse: true, key, isNew: true }]);
            }}
          >
            Add an item
          </Button>
        </div>
      )}
    </FormDialog>
  );
}

function Lists() {
  const { state, retry } = useLoad(loadSettings);
  const [changing, setChanging] = useState<CaseListName | null>(null);
  return (
    <WhenLoaded state={state} label="Loading the lists" retry={retry}>
      {(settings) => (
        <>
          {settings.updatedAt === null && (
            <Notice title="These are the lists Fairfold starts with">
              <p>Change any of them to the words your team uses before the first referral.</p>
            </Notice>
          )}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {caseListNames.map((name) => (
              <Panel
                key={name}
                title={listWords[name].title}
                actions={
                  <Button
                    onClick={() => {
                      setChanging(name);
                    }}
                  >
                    Change <span className="sr-only">{listWords[name].title}</span>
                  </Button>
                }
              >
                <p className="-mt-2 pb-2 text-sm text-muted">{listWords[name].hint}</p>
                <ul role="list" className="flex flex-col gap-1">
                  {settings.lists[name].map(({ code, label, inUse }) => (
                    <li key={code} className="flex flex-wrap items-center gap-2 text-ink">
                      {label}
                      {!inUse && <Tag>Put away</Tag>}
                    </li>
                  ))}
                </ul>
              </Panel>
            ))}
          </div>
          {changing !== null && (
            <ListDialog
              name={changing}
              settings={settings}
              onSaved={() => {
                setChanging(null);
                retry();
              }}
              onClose={() => {
                setChanging(null);
              }}
            />
          )}
        </>
      )}
    </WhenLoaded>
  );
}

export default function ListsPage() {
  return (
    <SetUp
      at={CASE_SETTINGS_PATH}
      description="The choices your team is offered on a case, in your own words."
    >
      <Lists />
    </SetUp>
  );
}
