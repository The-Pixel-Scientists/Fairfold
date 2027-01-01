// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  DataTable,
  FormField,
  Input,
  Link,
  PageHeader,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { addTheme, updateTheme } from '../contracts/index.ts';
import type { Theme } from '../contracts/index.ts';
import { loadThemes } from './loaders.ts';
import { FormDialog, Gate, RowButton, Said } from './Page.tsx';
import { ATLAS_PATH, MAP_PATH, withChoices } from './paths.ts';
import { naming, topField } from './problems.ts';
import { SectionNav } from './SectionNav.tsx';
import { number } from './words.ts';

/** One word or phrase to a line, less the empty ones. */
const wordsIn = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

function ThemeDialog({
  theme,
  onClose,
  onSaved,
}: {
  theme?: Theme;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const [draft, setDraft] = useState({
    name: theme?.name ?? '',
    description: theme?.description ?? '',
    words: theme?.words.join('\n') ?? '',
    archived: theme?.archived ?? false,
  });
  const opened = useOpened(theme);
  const form = useSubmit(
    ['name', 'description', 'words'],
    naming(topField, async () => {
      const body = {
        name: draft.name,
        description: draft.description,
        words: wordsIn(draft.words),
      };
      await (theme === undefined
        ? call(addTheme, { body })
        : opened((options) =>
            call(
              updateTheme,
              { params: { themeId: theme.id }, body: { ...body, archived: draft.archived } },
              options,
            ),
          ));
      onSaved(theme === undefined ? 'Theme added.' : 'Theme saved.');
    }),
  );
  return (
    <FormDialog
      title={theme === undefined ? 'Add a theme' : `Edit ${theme.name}`}
      submit="Save theme"
      form={form}
      onClose={onClose}
    >
      <FormField id="name" label="Name" error={form.errorFor('name')}>
        <Input
          value={draft.name}
          autoComplete="off"
          onChange={(event) => {
            setDraft({ ...draft, name: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="description"
        label="What it covers"
        optional
        error={form.errorFor('description')}
      >
        <Input
          value={draft.description}
          autoComplete="off"
          onChange={(event) => {
            setDraft({ ...draft, description: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="words"
        label="Words that mark it"
        hint="One word or phrase to a line. A grant that uses any of them has this theme. Endings do not matter, so school also finds schools."
        error={form.errorFor('words')}
      >
        <Textarea
          rows={7}
          value={draft.words}
          onChange={(event) => {
            setDraft({ ...draft, words: event.currentTarget.value });
          }}
        />
      </FormField>
      {theme !== undefined && (
        <Checkbox
          label="No longer in use, so it leaves the map and the lists"
          checked={draft.archived}
          onCheckedChange={(archived) => {
            setDraft({ ...draft, archived });
          }}
        />
      )}
    </FormDialog>
  );
}

function Page() {
  const { state, retry } = useLoad(loadThemes);
  const manage = useCan('atlas.settings.manage');
  const [editing, setEditing] = useState<{ theme?: Theme } | null>(null);
  const [notice, setNotice] = useState('');
  const columns: readonly Column<Theme>[] = [
    {
      key: 'name',
      header: 'Theme',
      rowHeader: true,
      cell: (row) => (
        <span className="flex max-w-96 min-w-48 flex-col gap-1 wrap-anywhere whitespace-normal">
          <span className="flex flex-wrap items-center gap-2">
            {row.name}
            {row.archived && <Tag>No longer in use</Tag>}
          </span>
          {row.description !== null && (
            <span className="text-sm font-normal text-muted">{row.description}</span>
          )}
        </span>
      ),
    },
    {
      key: 'words',
      header: 'Words that mark it',
      cell: (row) => (
        <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">
          {row.words.join(', ')}
        </span>
      ),
    },
    {
      key: 'grants',
      header: "Others' grants, every year",
      align: 'end',
      cell: (row) =>
        row.archived ? (
          number(row.grants)
        ) : (
          <Link to={withChoices(MAP_PATH, { theme: row.id })}>
            {number(row.grants)}
            <span className="sr-only"> grants: {row.name}</span>
          </Link>
        ),
    },
    ...(manage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: Theme) => (
              <RowButton
                about={row.name}
                onClick={() => {
                  setEditing({ theme: row });
                }}
              >
                Edit
              </RowButton>
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader
        title="Themes"
        description="The causes you care about, in your own words. A grant has a theme when its title, description, programme or subjects use one of the theme's words."
        breadcrumbs={[{ label: 'Funding Map', to: ATLAS_PATH }, { label: 'Themes' }]}
        actions={
          manage && (
            <Button
              variant="primary"
              onClick={() => {
                setEditing({});
              }}
            >
              Add a theme
            </Button>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading themes" retry={retry}>
        {({ themes }) => (
          <DataTable
            caption="Themes and the words that mark them"
            captionHidden
            columns={columns}
            rows={themes}
            rowKey={(row) => row.id}
            empty="None yet. The overview offers the usual ones."
          />
        )}
      </WhenLoaded>
      {editing !== null && (
        <ThemeDialog
          {...editing}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={(words) => {
            setEditing(null);
            setNotice(words);
            retry();
          }}
        />
      )}
    </>
  );
}

export default function ThemesPage() {
  return (
    <Gate permission="atlas.map.read" title="Themes">
      <Page />
    </Gate>
  );
}
