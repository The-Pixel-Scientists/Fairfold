// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every grant other funders have published to one organisation, year by year
// and funder by funder, with the recipients of the same name to settle.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  ChartPanel,
  DataTable,
  EmptyState,
  MonthColumns,
  PageHeader,
  Panel,
  saveText,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { getOrganisationGrantsFile } from '../contracts/index.ts';
import type { OrganisationFunding } from '../contracts/index.ts';
import { Credits } from './Credits.tsx';
import { grantColumns } from './grantColumns.tsx';
import { loadOrganisationGrants } from './loaders.ts';
import {
  AboutFigures,
  FunderBars,
  SameName,
  sumUp,
  useOrganisationFunding,
} from './OrganisationFunding.tsx';
import { FundingStats } from './OrganisationFundingPanel.tsx';
import { Gate, More, Said, useParam } from './Page.tsx';
import { ATLAS_PATH } from './paths.ts';
import { usePages } from './usePages.ts';
import { count, formatDay, money, number, shortMoney, shortYear } from './words.ts';

type Year = OrganisationFunding['years'][number];
type FunderRow = OrganisationFunding['funders'][number];

function Years({ funding }: { funding: OrganisationFunding }) {
  const { years, currency } = funding;
  const most = [...years].sort((a, b) => b.amountMinor - a.amountMinor)[0];
  if (most === undefined || most.amountMinor === 0 || years.length < 2) return null;
  const columns: readonly Column<Year>[] = [
    { key: 'year', header: 'Year', rowHeader: true, cell: (row) => row.name },
    { key: 'grants', header: 'Grants', align: 'end', cell: (row) => number(row.grants) },
    {
      key: 'amount',
      header: 'Money',
      align: 'end',
      cell: (row) => money(row.amountMinor, currency),
    },
  ];
  const without = years.filter(({ grants }) => grants === 0).length;
  return (
    <ChartPanel
      title="Year by year"
      takeaway={`They had most in ${most.name}: ${money(most.amountMinor, currency)}. ${
        without === 0 ? '' : `Nothing is published for ${count(without, 'year')} in between. `
      }The newest year is never complete, as funders publish after they award.`}
      numbers={
        <DataTable
          caption="Money from other funders each year"
          captionHidden
          columns={columns}
          rows={years}
          rowKey={(row) => row.name}
        />
      }
    >
      <MonthColumns
        title="Money from other funders, by the year it was awarded"
        series={[{ key: 'others', label: 'Money', tone: 'info' }]}
        columns={years.map(({ name, amountMinor }) => ({
          month: name,
          values: { others: amountMinor },
        }))}
        format={(value) => shortMoney(value, currency)}
        formatMonth={shortYear}
        nameMonth={(name) => name}
      />
    </ChartPanel>
  );
}

function Funders({ funding }: { funding: OrganisationFunding }) {
  const { funders, funderCount, currency } = funding;
  const [largest] = funders;
  if (largest === undefined) return null;
  const columns: readonly Column<FunderRow>[] = [
    { key: 'funder', header: 'Funder', rowHeader: true, cell: (row) => row.name },
    { key: 'grants', header: 'Grants', align: 'end', cell: (row) => number(row.grants) },
    {
      key: 'amount',
      header: 'Money',
      align: 'end',
      cell: (row) => money(row.amountMinor, currency),
    },
    { key: 'newest', header: 'Newest', cell: (row) => formatDay(row.lastAwardedOn) },
  ];
  return (
    <ChartPanel
      title="Funder by funder"
      takeaway={
        funderCount === 1
          ? `${largest.name} is the one other funder on record.`
          : `${largest.name} has given most: ${money(largest.amountMinor, currency)}.${
              funderCount > funders.length
                ? ` These are the ${number(funders.length)} who gave most, of ${number(funderCount)}.`
                : ''
            }`
      }
      numbers={
        <DataTable
          caption="What each funder has given"
          captionHidden
          columns={columns}
          rows={funders}
          rowKey={(row) => row.id}
        />
      }
    >
      <FunderBars funding={funding} most={funders.length} />
    </ChartPanel>
  );
}

const columns = grantColumns();

function Grants({ funding }: { funding: OrganisationFunding }) {
  const { organisationId, name } = funding;
  const { state, items, more, retry } = usePages(loadOrganisationGrants, organisationId);
  const [problem, setProblem] = useState('');
  async function download() {
    setProblem('');
    try {
      const file = await call(getOrganisationGrantsFile, { params: { organisationId } });
      saveText(file.name, file.csv, 'text/csv;charset=utf-8');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }
  return (
    <Panel
      title="Every grant"
      actions={<Button onClick={() => void download()}>Download as CSV</Button>}
    >
      <Said notice="" problem={problem} />
      <WhenLoaded state={state} label="Loading the grants" retry={retry}>
        {() => (
          <>
            <DataTable
              caption={`Grants other funders have published to ${name}, newest first`}
              captionHidden
              columns={columns}
              rows={items}
              rowKey={(row) => row.id}
            />
            {more !== null && (
              <More pending={more.pending} problem={more.problem} onMore={more.read} />
            )}
          </>
        )}
      </WhenLoaded>
    </Panel>
  );
}

function FundingView({
  funding,
  onChange,
}: {
  funding: OrganisationFunding;
  onChange: (funding: OrganisationFunding) => void;
}) {
  const title = `Who else funds ${funding.name}`;
  useRecordTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        description={funding.hasData ? sumUp(funding) : undefined}
        breadcrumbs={[{ label: 'Funding Map', to: ATLAS_PATH }, { label: funding.name }]}
      />
      {funding.hasData ? (
        <>
          {funding.grants > 0 && <FundingStats funding={funding} />}
          <AboutFigures funding={funding} />
          <SameName funding={funding} onChange={onChange} headingLevel="h2" />
          <div className="grid items-start gap-stack xl:grid-cols-2 [&>*:only-child]:col-span-full">
            <Years funding={funding} />
            <Funders funding={funding} />
          </div>
          {funding.grants > 0 && (
            // A new answer changes what is on the list, so it is read again.
            <Grants
              key={funding.answers.map(({ id, same }) => `${id} ${String(same)}`).join()}
              funding={funding}
            />
          )}
          <Credits credits={funding.credits} licences={funding.licences} />
        </>
      ) : (
        <EmptyState title="There is no open data here yet">
          <p>
            Whoever runs Fairfold for you chooses where it comes from. The self-hosting guide says
            how.
          </p>
        </EmptyState>
      )}
    </>
  );
}

function Page() {
  const { state, retry, change } = useOrganisationFunding(useParam('organisationId'));
  return (
    <WhenLoaded state={state} label="Loading who else funds them" retry={retry}>
      {(funding) => <FundingView funding={funding} onChange={change} />}
    </WhenLoaded>
  );
}

export default function OrganisationFundingPage() {
  return (
    <Gate permission="atlas.map.read" title="Who else funds an organisation">
      <Page />
    </Gate>
  );
}
