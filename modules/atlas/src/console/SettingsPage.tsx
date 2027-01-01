// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { currencyOf, minorDigitsOf, plainAmount } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  Checkbox,
  DataTable,
  ErrorSummary,
  FormField,
  Input,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { keepingOthers, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addStage,
  listFunders,
  sizeName,
  updateSettings,
  updateStage,
} from '../contracts/index.ts';
import type { AtlasSettings, FunderSummary, SettingsInput, Stage } from '../contracts/index.ts';
import { Find } from './Find.tsx';
import { loadSettings, loadStages } from './loaders.ts';
import { FormDialog, Gate, RowButton, Said } from './Page.tsx';
import { ATLAS_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';
import { SectionNav } from './SectionNav.tsx';
import { count, number } from './words.ts';

/** A whole number, or one the API refuses beside its box. */
const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : -1);

/** The amounts typed, one to a line, in minor units. A line that is not an amount becomes 0, which is refused. */
function edgesIn(text: string, currency: string): number[] {
  const factor = 10 ** minorDigitsOf(currencyOf(currency));
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const plain = plainAmount(line);
      return plain === null || plain.startsWith('-') ? 0 : Math.round(Number(plain) * factor);
    });
}

const typed = (edge: number, currency: string) =>
  number(edge / 10 ** minorDigitsOf(currencyOf(currency)));

/** Keeps what a colleague has changed since the page was opened. */
const saveSettings = keepingOthers<AtlasSettings, SettingsInput>({
  load: loadSettings,
  input: ({ years, fewGrants, sizeEdges, ownFunder }) => ({
    years,
    fewGrants,
    sizeEdges,
    ownFunderId: ownFunder?.id ?? null,
  }),
  send: (body, options) => call(updateSettings, { body }, options),
});

function MapSettings({ settings, onSaved }: { settings: AtlasSettings; onSaved: () => void }) {
  const { currency } = settings;
  const [draft, setDraft] = useState({
    years: String(settings.years),
    fewGrants: String(settings.fewGrants),
    edges: settings.sizeEdges.map((edge) => typed(edge, currency)).join('\n'),
  });
  const form = useSubmit(
    ['years', 'fewGrants', 'sizeEdges'],
    naming(topField, async () => {
      await saveSettings(settings, {
        years: whole(draft.years),
        fewGrants: whole(draft.fewGrants),
        sizeEdges: edgesIn(draft.edges, currency),
      });
      onSaved();
    }),
  );
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-xl flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="years"
        label="How many years to show"
        hint="Every page starts from this many, this one included. Anyone can look at others."
        error={form.errorFor('years')}
      >
        <Input
          className="max-w-24"
          inputMode="numeric"
          autoComplete="off"
          value={draft.years}
          onChange={(event) => {
            change({ years: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="fewGrants"
        label="How few grants count as a gap"
        hint="A place and theme with this many grants or fewer is shaded when you compare them."
        error={form.errorFor('fewGrants')}
      >
        <Input
          className="max-w-24"
          inputMode="numeric"
          autoComplete="off"
          value={draft.fewGrants}
          onChange={(event) => {
            change({ fewGrants: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="sizeEdges"
        label={`Where one size of grant ends and the next begins, in ${currency}`}
        hint="One amount to a line, smallest first."
        error={form.errorFor('sizeEdges')}
      >
        <Textarea
          className="max-w-60"
          rows={7}
          value={draft.edges}
          onChange={(event) => {
            change({ edges: event.currentTarget.value });
          }}
        />
      </FormField>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

/** Which funder in open data is this workspace, so its grants are not counted as others'. */
function WhoWeAre({ settings, onSaved }: { settings: AtlasSettings; onSaved: () => void }) {
  const [found, setFound] = useState<readonly FunderSummary[] | null>(null);
  const [problem, setProblem] = useState('');
  const { ownFunder } = settings;

  async function attempt(work: () => Promise<void>) {
    setProblem('');
    try {
      await work();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }
  const find = (words: string) =>
    attempt(async () => {
      if (words === '') {
        setFound(null);
        return;
      }
      const { funders } = await call(listFunders, { query: { search: words, from: 1990 } });
      setFound(funders.slice(0, 8));
    });
  const save = (ownFunderId: string | null) =>
    attempt(async () => {
      await saveSettings(settings, { ownFunderId });
      onSaved();
    });

  return (
    <Panel title="Which funder is us">
      <p className="max-w-prose text-body text-ink">
        If you publish your own grants as open data, say which funder you are. Your published grants
        then leave the others&rsquo; figures, and the ones in Grants stand beside them.
      </p>
      <Said notice="" problem={problem} />
      {ownFunder !== null ? (
        <p className="flex flex-wrap items-center gap-3 text-body text-ink">
          <span>
            You are <span className="font-medium">{ownFunder.name}</span>.
          </span>
          <Button onClick={() => void save(null)}>That is not us</Button>
        </p>
      ) : (
        <>
          <Find label="Search funders by name" onFind={(words) => void find(words)} />
          <div role="status">
            {found !== null && found.length === 0 && (
              <p className="text-body text-muted">No funder in open data has that in its name.</p>
            )}
            {found !== null && found.length > 0 && (
              <ul role="list" className="flex max-w-xl flex-col divide-y divide-divider">
                {found.map((funder) => (
                  <li
                    key={funder.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2 text-body text-ink"
                  >
                    <span>
                      {funder.name}, {count(funder.grants, 'grant')}
                    </span>
                    <RowButton about={`: ${funder.name}`} onClick={() => void save(funder.id)}>
                      This is us
                    </RowButton>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

function StageDialog({
  stage,
  onClose,
  onSaved,
}: {
  stage?: Stage;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const [draft, setDraft] = useState({
    name: stage?.name ?? '',
    closes: stage?.closes ?? false,
    archived: stage?.archived ?? false,
  });
  const opened = useOpened(stage);
  const form = useSubmit(
    ['name'],
    naming(topField, async () => {
      const { name, closes, archived } = draft;
      await (stage === undefined
        ? call(addStage, { body: { name, closes } })
        : opened((options) =>
            call(
              updateStage,
              { params: { stageId: stage.id }, body: { name, closes, archived } },
              options,
            ),
          ));
      onSaved(stage === undefined ? 'Stage added.' : 'Stage saved.');
    }),
  );
  return (
    <FormDialog
      title={stage === undefined ? 'Add a stage' : `Edit ${stage.name}`}
      submit="Save stage"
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
      {(stage?.gaps ?? 0) > 0 ? (
        <p className="text-sm text-muted">
          {draft.closes
            ? 'A gap that reaches this stage is finished.'
            : 'A gap at this stage is still open.'}{' '}
          That cannot change while gaps are at it.
        </p>
      ) : (
        <Checkbox
          label="A gap that reaches this stage is finished"
          checked={draft.closes}
          onCheckedChange={(closes) => {
            setDraft({ ...draft, closes });
          }}
        />
      )}
      {stage !== undefined && (
        <Checkbox
          label="No longer in use, so no gap can move to it"
          checked={draft.archived}
          onCheckedChange={(archived) => {
            setDraft({ ...draft, archived });
          }}
        />
      )}
    </FormDialog>
  );
}

function Stages({ manage }: { manage: boolean }) {
  const { state, retry } = useLoad(loadStages);
  const [editing, setEditing] = useState<{ stage?: Stage } | null>(null);
  const [notice, setNotice] = useState('');
  const columns: readonly Column<Stage>[] = [
    {
      key: 'name',
      header: 'Stage',
      rowHeader: true,
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-2">
          {row.name}
          {row.archived && <Tag>No longer in use</Tag>}
        </span>
      ),
    },
    { key: 'closes', header: 'Finishes a gap', cell: (row) => (row.closes ? 'Yes' : 'No') },
    { key: 'gaps', header: 'Gaps at it', align: 'end', cell: (row) => number(row.gaps) },
    ...(manage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: Stage) => (
              <RowButton
                about={row.name}
                onClick={() => {
                  setEditing({ stage: row });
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
    <Panel
      title="Stages a gap moves through"
      actions={
        manage && (
          <Button
            onClick={() => {
              setEditing({});
            }}
          >
            Add a stage
          </Button>
        )
      }
    >
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading stages" retry={retry}>
        {({ stages }) => (
          <DataTable
            caption="Stages, in order"
            captionHidden
            columns={columns}
            rows={stages}
            rowKey={(row) => row.id}
            empty="None yet. The overview offers the usual ones."
          />
        )}
      </WhenLoaded>
      {editing !== null && (
        <StageDialog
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
    </Panel>
  );
}

function ReadOnly({ settings }: { settings: AtlasSettings }) {
  const { years, fewGrants, sizeEdges, ownFunder, currency } = settings;
  return (
    <SummaryList
      items={[
        { term: 'Years shown', value: number(years) },
        { term: 'How few grants count as a gap', value: `${number(fewGrants)} or fewer` },
        {
          term: 'Sizes of grant',
          value: Array.from({ length: sizeEdges.length + 1 }, (_, size) =>
            sizeName(size, sizeEdges, currency),
          ).join('; '),
        },
        { term: 'Which funder is us', value: ownFunder?.name ?? 'Not said' },
      ]}
    />
  );
}

function Page() {
  const { state, retry } = useLoad(loadSettings);
  const manage = useCan('atlas.settings.manage');
  const [notice, setNotice] = useState('');
  const saved = () => {
    setNotice('Settings saved.');
    retry();
  };
  return (
    <>
      <PageHeader
        title="Settings"
        description="How the Funding Map counts and what your team calls things. Whoever runs Fairfold for you chooses where the data comes from."
        breadcrumbs={[{ label: 'Funding Map', to: ATLAS_PATH }, { label: 'Settings' }]}
      >
        <SectionNav />
      </PageHeader>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading settings" retry={retry}>
        {(settings) => (
          <>
            <Panel title="What the map shows">
              {manage ? (
                <MapSettings settings={settings} onSaved={saved} />
              ) : (
                <ReadOnly settings={settings} />
              )}
            </Panel>
            {manage && <WhoWeAre settings={settings} onSaved={saved} />}
          </>
        )}
      </WhenLoaded>
      <Stages manage={manage} />
    </>
  );
}

export default function SettingsPage() {
  return (
    <Gate permission="atlas.map.read" title="Settings">
      <Page />
    </Gate>
  );
}
