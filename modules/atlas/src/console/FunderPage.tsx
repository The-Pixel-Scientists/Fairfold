// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ChartPanel,
  DataTable,
  HorizontalBars,
  Notice,
  PageHeader,
  Panel,
  Stats,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { Funder } from '../contracts/index.ts';
import { Credits } from './Credits.tsx';
import { grantColumns } from './grantColumns.tsx';
import { loadFunder } from './loaders.ts';
import { Gate, LinkButton, useParam } from './Page.tsx';
import { ATLAS_PATH, FUNDERS_PATH, GRANTS_PATH, MAP_PATH, withChoices } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { count, formatDay, money, number, shortMoney } from './words.ts';

type Share = Funder['places'][number];

function Shares({
  title,
  heading,
  rows,
  currency,
  ranked = false,
  takeaway,
}: {
  title: string;
  heading: string;
  rows: readonly Share[];
  currency: string;
  /** Largest first, where the rows have no order of their own. */
  ranked?: boolean;
  takeaway: (largest: Share) => string;
}) {
  const columns: readonly Column<Share>[] = [
    { key: 'label', header: heading, rowHeader: true, cell: (row) => row.label },
    { key: 'grants', header: 'Grants', align: 'end', cell: (row) => number(row.grants) },
    {
      key: 'amount',
      header: 'Money',
      align: 'end',
      cell: (row) => money(row.amountMinor, currency),
    },
  ];
  const inOrder = rows.filter(({ grants }) => grants > 0);
  const byAmount = [...inOrder].sort((a, b) => b.amountMinor - a.amountMinor);
  const given = ranked ? byAmount : inOrder;
  const largest = byAmount[0];
  if (largest === undefined) return null;
  return (
    <ChartPanel
      title={title}
      takeaway={takeaway(largest)}
      summary={given
        .map(
          (row) =>
            `${row.label}: ${money(row.amountMinor, currency)} in ${count(row.grants, 'grant')}.`,
        )
        .join(' ')}
      numbers={
        <DataTable
          caption={`${title}, in numbers`}
          captionHidden
          columns={columns}
          rows={given}
          rowKey={(row) => row.key}
        />
      }
    >
      <HorizontalBars
        series={[{ name: 'Money', fill: 'fill-info' }]}
        max={Math.max(1, largest.amountMinor)}
        rows={given.map((row) => ({
          key: row.key,
          label: row.label,
          values: [{ value: row.amountMinor, text: shortMoney(row.amountMinor, currency) }],
        }))}
      />
    </ChartPanel>
  );
}

const recent = grantColumns('funder');

function FunderView({ funder }: { funder: Funder }) {
  useRecordTitle(funder.name);
  const { currency, firstAwardedOn, lastAwardedOn } = funder;
  const years = { from: Number(funder.years[0]?.key), to: Number(funder.years.at(-1)?.key) };
  const here = Number.isNaN(years.from) ? { funder: funder.id } : { ...years, funder: funder.id };
  return (
    <>
      <PageHeader
        title={funder.name}
        description={
          firstAwardedOn === null || lastAwardedOn === null
            ? 'No grants on record.'
            : `Published grants from ${formatDay(firstAwardedOn)} to ${formatDay(lastAwardedOn)}.`
        }
        breadcrumbs={[
          { label: 'Funding Map', to: ATLAS_PATH },
          { label: 'Funders', to: FUNDERS_PATH },
          { label: funder.name },
        ]}
        actions={
          <>
            <LinkButton to={withChoices(MAP_PATH, here)}>Show on the map</LinkButton>
            <LinkButton to={withChoices(GRANTS_PATH, here)}>See every grant</LinkButton>
          </>
        }
      />
      <SectionNav />
      {funder.isOwn && (
        <Notice title="This is your own organisation">
          Your published grants are left out of what others give, so nothing is counted twice.
        </Notice>
      )}
      <Stats
        label="What this funder has given"
        items={[
          { label: 'Grants', value: number(funder.grants) },
          {
            label: 'Money',
            value: shortMoney(funder.amountMinor, currency),
            ...(funder.otherCurrency > 0 && {
              detail: `${count(funder.otherCurrency, 'grant')} in another currency left out`,
            }),
          },
          {
            label: 'Typical grant',
            value:
              funder.typicalMinor === null ? 'None' : shortMoney(funder.typicalMinor, currency),
            detail: 'Half are larger, half smaller',
          },
          {
            label: 'Reference',
            value: <span className="text-body font-medium break-all">{funder.reference}</span>,
          },
        ]}
      />
      <Shares
        title="Year by year"
        heading="Year"
        rows={funder.years}
        currency={currency}
        takeaway={(largest) =>
          `The most in one year was ${money(largest.amountMinor, currency)}, in ${largest.label}.`
        }
      />
      <div className="grid gap-stack xl:grid-cols-2">
        <Shares
          title="Places"
          heading="Place"
          rows={funder.places}
          currency={currency}
          ranked
          takeaway={(largest) =>
            `${largest.label} has had the most: ${money(largest.amountMinor, currency)}.`
          }
        />
        <Shares
          title="Themes"
          heading="Theme"
          rows={funder.themes}
          currency={currency}
          ranked
          takeaway={(largest) =>
            `Of your themes, the most money went to ${largest.label}. A grant can have more than one.`
          }
        />
        <Shares
          title="Sizes of grant"
          heading="Size"
          rows={funder.sizes}
          currency={currency}
          takeaway={() => {
            const common = [...funder.sizes].sort((a, b) => b.grants - a.grants)[0];
            return `The most common size is ${common?.label.toLowerCase() ?? 'not known'}.`;
          }}
        />
      </div>
      <Panel title="Newest grants">
        <DataTable
          caption={`The newest grants from ${funder.name}`}
          captionHidden
          columns={recent}
          rows={funder.recent}
          rowKey={(row) => row.id}
          empty="None on record."
        />
      </Panel>
      <Credits credits={funder.credits} />
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadFunder, useParam('funderId'));
  return (
    <WhenLoaded state={state} label="Loading the funder" retry={retry}>
      {(funder) => <FunderView funder={funder} />}
    </WhenLoaded>
  );
}

export default function FunderPage() {
  return (
    <Gate permission="atlas.map.read" title="Funder">
      <Page />
    </Gate>
  );
}
