// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Random audit samples (#210): every sample drawn, with how far its audits
// have got, and a form to draw a new one. The form says how many grants
// the rules keep before anything is drawn.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  CurrencyInput,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Link,
  Meter,
  PageHeader,
  Panel,
  Select,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
  useBaseCurrency,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';
import { currencyWords, formatNumber } from '@pixel-scientists/domain/platform';

import { drawAuditSample } from '../../contracts/index.ts';
import type { AuditPool, AuditRules, AuditSampleSummary } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { auditPath, loadAuditSamples, loadPool, rulesText } from './words.ts';

const nobody = { programmeId: null, decidedYear: null, minAwardMinor: null, maxAwardMinor: null };

/** Pence from what CurrencyInput gives: a number of pounds, or null where nothing usable was typed. */
function toMinor(value: unknown): number | null {
  if (typeof value === 'object' && value !== null && 'amountMinor' in value) {
    const minor = value.amountMinor;
    return typeof minor === 'number' ? minor : null;
  }
  return null;
}

function DrawForm({ onCancel }: { onCancel: () => void }) {
  const currency = useBaseCurrency();
  const navigate = useNavigate();
  const [rules, setRules] = useState<AuditRules>(nobody);
  const [pool, setPool] = useState<AuditPool | null>(null);
  const [title, setTitle] = useState('');
  const [size, setSize] = useState('10');
  const [seed, setSeed] = useState('');
  const [min, setMin] = useState<unknown>(null);
  const [max, setMax] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let live = true;
    loadPool(rules).then(
      (next) => {
        if (live) setPool(next);
      },
      (error: unknown) => {
        if (live) setProblem(asProblem(error)?.detail ?? 'The grants could not be counted.');
      },
    );
    return () => {
      live = false;
    };
  }, [rules]);

  const wanted = Number(size);
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (title.trim() === '') {
          setProblem('Give the sample a name, such as Year-end audit 2026.');
          return;
        }
        if (!Number.isInteger(wanted) || wanted < 1 || wanted > 1000) {
          setProblem('Enter how many grants to pick, from 1 to 1,000.');
          return;
        }
        setBusy(true);
        setProblem('');
        call(drawAuditSample, {
          body: {
            title,
            rules,
            size: wanted,
            ...(seed.trim() !== '' && { seed: seed.trim() }),
          },
        })
          .then((sample) => {
            navigate(auditPath(sample.id));
          })
          .catch((error: unknown) => {
            setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
            setBusy(false);
          });
      }}
    >
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <FormField id="audit-title" label="Name of the sample">
        <Input
          value={title}
          maxLength={120}
          onChange={(event) => {
            setTitle(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="grid gap-4 md:grid-cols-2">
        <FormField id="audit-programme" label="Programme">
          <Select
            value={rules.programmeId ?? ''}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setRules({ ...rules, programmeId: value === '' ? null : value });
            }}
          >
            <option value="">Every programme</option>
            {pool?.programmes.map((programme) => (
              <option key={programme.id} value={programme.id}>
                {programme.title} ({programme.grants})
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="audit-year" label="Year of the decision">
          <Select
            value={rules.decidedYear === null ? '' : String(rules.decidedYear)}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setRules({ ...rules, decidedYear: value === '' ? null : Number(value) });
            }}
          >
            <option value="">Any year</option>
            {pool?.years.map((year) => (
              <option key={year} value={String(year)}>
                {year}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          id="audit-min"
          label="Smallest award"
          hint={`Optional. In ${currencyWords(currency)}, your base currency.`}
        >
          <CurrencyInput
            currency={currency}
            value={min}
            onChange={(next) => {
              setMin(next);
              setRules({ ...rules, minAwardMinor: toMinor(next) });
            }}
          />
        </FormField>
        <FormField
          id="audit-max"
          label="Largest award"
          hint={`Optional. In ${currencyWords(currency)}, your base currency.`}
        >
          <CurrencyInput
            currency={currency}
            value={max}
            onChange={(next) => {
              setMax(next);
              setRules({ ...rules, maxAwardMinor: toMinor(next) });
            }}
          />
        </FormField>
      </div>
      {pool !== null && (
        <p
          role="status"
          className="rounded-md border border-divider bg-surface px-4 py-3 text-body"
        >
          {pool.population === 0
            ? 'No grants match these rules yet.'
            : `${formatNumber(pool.population)} grant${pool.population === 1 ? '' : 's'} match, awarded ${pounds(pool.awardedMinor, pool.currency)} in all.`}
          {pool.missingRates.length > 0 &&
            ` No exchange rate is recorded yet for ${pool.missingRates.join(', ')}, so awards in ${pool.missingRates.length === 1 ? 'it' : 'them'} are not in that figure and fit no award band.`}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <FormField id="audit-size" label="How many grants to pick">
          <Input
            inputMode="numeric"
            className="max-w-32"
            value={size}
            onChange={(event) => {
              setSize(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id="audit-seed"
          label="Seed"
          optional
          hint="Leave blank for a random one. Enter a past sample's seed and rules to draw the same grants again."
        >
          <Input
            value={seed}
            maxLength={64}
            onChange={(event) => {
              setSeed(event.currentTarget.value);
            }}
          />
        </FormField>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={busy || pool?.population === 0}>
          Draw the sample
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function SamplesView({ samples }: { samples: readonly AuditSampleSummary[] }) {
  const tenantDay = useTenantDay();
  const currency = useBaseCurrency();
  const columns: readonly Column<AuditSampleSummary>[] = [
    {
      key: 'title',
      header: 'Sample',
      rowHeader: true,
      cell: (sample) => (
        <span className="block min-w-40 whitespace-normal">
          <Link to={auditPath(sample.id)}>{sample.title}</Link>
          <span className="block text-sm text-muted">
            {rulesText(sample.rules, sample.programmeTitle, currency)}
          </span>
        </span>
      ),
    },
    {
      key: 'drawn',
      header: 'Drawn',
      cell: (sample) => formatDate(tenantDay(sample.drawnAt)),
    },
    {
      key: 'picked',
      header: 'Picked',
      align: 'end',
      cell: (sample) => `${String(sample.picked)} of ${String(sample.population)}`,
    },
    {
      key: 'progress',
      header: 'Audited',
      cell: (sample) => (
        <div className="min-w-40">
          <Meter
            label={`Audits done in ${sample.title}`}
            value={sample.done}
            max={Math.max(sample.picked, 1)}
            valueText={`${String(sample.done)} of ${String(sample.picked)}`}
            tone={sample.done === sample.picked ? 'success' : 'accent'}
          />
        </div>
      ),
    },
    {
      key: 'issues',
      header: 'Issues',
      align: 'end',
      cell: (sample) => String(sample.issues),
    },
  ];
  if (samples.length === 0) {
    return (
      <EmptyState title="No samples drawn yet" headingLevel="h2">
        <p>
          Draw a sample to pick grants for audit at random. The seed and rules are kept, so anyone
          can draw the same grants again and see the choice was fair.
        </p>
      </EmptyState>
    );
  }
  return (
    <DataTable
      caption="Audit samples"
      captionHidden
      columns={columns}
      rows={samples}
      rowKey={(sample) => sample.id}
    />
  );
}

function Samples() {
  const canDraw = useCan('grants.decisions.record');
  const [drawing, setDrawing] = useState(false);
  const { state, retry } = useLoad(loadAuditSamples);
  return (
    <>
      <PageHeader
        title="Audit samples"
        description="Pick grants for audit at random, by programme, year and size of award, and record what each audit found."
        actions={
          canDraw && !drawing ? (
            <Button
              variant="primary"
              onClick={() => {
                setDrawing(true);
              }}
            >
              Draw a sample
            </Button>
          ) : undefined
        }
      />
      <div className="flex flex-col gap-6">
        {drawing && (
          <Panel title="Draw a sample">
            <DrawForm
              onCancel={() => {
                setDrawing(false);
              }}
            />
          </Panel>
        )}
        <WhenLoaded state={state} label="Loading the audit samples" retry={retry}>
          {({ samples }) => <SamplesView samples={samples} />}
        </WhenLoaded>
      </div>
    </>
  );
}

/** Every audit sample drawn, and a way to draw another. */
export default function AuditSamplesPage() {
  return (
    <ReadPage title="Audit samples">
      <Samples />
    </ReadPage>
  );
}
