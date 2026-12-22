// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  Stats,
  useAction,
  useCan,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { Support } from '../contracts/index.ts';
import { ConfirmButton } from './ConfirmButton.tsx';
import { loadSupport, removeSupport } from './loaders.ts';
import { ActivitySections, ActivitiesScreen, LinkButton, Nothing } from './parts.tsx';
import { ACTIVITIES_PATH, SUPPORT_PATH } from './paths.ts';
import { SupportDialog } from './SupportDialog.tsx';
import { supportColumns } from './tables.tsx';
import { count, formatDate, timeWords } from './words.ts';

const TITLE = 'Help for grantees';

/** Help given to grantees beside their money, latest first. */
export default function SupportPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadSupport, list.key);
  const canManage = useCan('dca.projects.manage');
  const [open, setOpen] = useState<Support | 'new' | null>(null);
  const action = useAction();
  const one = ['grantee', 'grant', 'project'].some((name) => list.value(name) !== '');
  const columns: readonly Column<Support>[] = [
    ...supportColumns(),
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: Support) => {
              const about = `help given to ${row.grantee.name} on ${formatDate(row.givenOn)}`;
              return (
                <span className="flex gap-1">
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setOpen(row);
                    }}
                  >
                    Correct<span className="sr-only"> {about}</span>
                  </Button>
                  <ConfirmButton
                    label="Take out"
                    about={about}
                    title="Take out this record?"
                    detail={`The ${about} is deleted, for a record made in error.`}
                    submit="Take out record"
                    action={() => removeSupport(row.id)}
                    onDone={() => {
                      action.say('Record taken out.');
                      retry();
                    }}
                  />
                </span>
              );
            },
          },
        ]
      : []),
  ];
  return (
    <ActivitiesScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[{ label: 'Activities', to: ACTIVITIES_PATH }, { label: TITLE }]}
        description="Advice, training, visits and anything else you give a grantee beside its money."
        actions={
          canManage && (
            <Button
              variant="primary"
              onClick={() => {
                setOpen('new');
              }}
            >
              Record help given
            </Button>
          )
        }
      >
        <ActivitySections />
      </PageHeader>
      {action.said}
      <WhenLoaded state={state} label="Loading help given" retry={retry}>
        {({ list: found, words }) => (
          <>
            <Stats
              label="Help given, for what is shown"
              items={[
                { label: 'Times help was given', value: formatNumber(found.total) },
                { label: 'Grantees helped', value: formatNumber(found.grantees) },
                {
                  label: 'Staff time recorded',
                  value: found.minutes === 0 ? 'None' : timeWords(found.minutes),
                },
              ]}
            />
            <Panel title="Help given">
              <PagedToolbar
                list={list}
                search="Grantee or what was done"
                filters={[
                  {
                    name: 'kind',
                    label: 'Kind of help',
                    options: [
                      { value: '', label: 'Any kind' },
                      ...words.supportKinds.map((word) => ({ value: word.key, label: word.label })),
                    ],
                  },
                ]}
                found={count(found.total, 'record')}
              >
                {one && <LinkButton to={SUPPORT_PATH}>Every grantee</LinkButton>}
              </PagedToolbar>
              <DataTable
                caption="Help given to grantees, latest first"
                captionHidden
                columns={columns}
                rows={found.support}
                rowKey={(row) => row.id}
                empty={<Nothing>No help recorded that matches.</Nothing>}
              />
              <Pager
                list={list}
                page={found.page}
                pageSize={found.pageSize}
                total={found.total}
                label="Pages of help given"
              />
            </Panel>
          </>
        )}
      </WhenLoaded>
      {open !== null && (
        <SupportDialog
          support={open === 'new' ? null : open}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            action.say(`Help given to ${saved.grantee.name} saved.`);
            retry();
          }}
        />
      )}
    </ActivitiesScreen>
  );
}
