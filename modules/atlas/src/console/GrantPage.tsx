// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  Link,
  LongText,
  PageHeader,
  Panel,
  SummaryList,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { regionName } from '../contracts/index.ts';
import type { OpenGrant } from '../contracts/index.ts';
import { Credits } from './Credits.tsx';
import { grantColumns, grantTitle, recipientName } from './grantColumns.tsx';
import { loadGrant } from './loaders.ts';
import { Gate, useParam } from './Page.tsx';
import { ATLAS_PATH, funderPath, GRANTS_PATH, MAP_PATH, withChoices } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { formatDay, money } from './words.ts';

const placedWords = {
  delivery: 'where the work happens',
  recipient: 'where the recipient is based',
  staff: 'where your colleagues said it belongs',
} as const;

const others = grantColumns('recipient');

function GrantView({ grant }: { grant: OpenGrant }) {
  const title = grantTitle(grant);
  useRecordTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Funding Map', to: ATLAS_PATH },
          { label: 'Grants', to: GRANTS_PATH },
          { label: title },
        ]}
      />
      <SectionNav />
      <Panel title="The grant">
        <SummaryList
          items={[
            { term: 'Funder', value: <Link to={funderPath(grant.funderId)}>{grant.funder}</Link> },
            { term: 'Went to', value: recipientName(grant) },
            { term: 'Amount', value: money(grant.amountMinor, grant.currency) },
            { term: 'Awarded', value: formatDay(grant.awardedOn) },
            {
              term: 'What it is for',
              value:
                grant.description === null ? (
                  'Not given'
                ) : (
                  <LongText label="the description">{grant.description}</LongText>
                ),
            },
            ...(grant.programme === null ? [] : [{ term: 'Programme', value: grant.programme }]),
            ...(grant.subjects === null ? [] : [{ term: 'Subjects', value: grant.subjects }]),
            {
              term: 'Place',
              value: `${regionName(grant.place)}${grant.placedBy === null ? '' : `, from ${placedWords[grant.placedBy]}`}${grant.placeName === null || grant.placeName === regionName(grant.place) ? '' : ` (${grant.placeName})`}`,
            },
            {
              term: 'Themes here',
              value:
                grant.themes.length === 0
                  ? 'None of your themes'
                  : grant.themes.map(({ id, name }, index) => (
                      <span key={id}>
                        {index > 0 && ', '}
                        <Link to={withChoices(MAP_PATH, { theme: id })}>{name}</Link>
                      </span>
                    )),
            },
            { term: "The funder's reference", value: grant.reference },
            { term: 'Published by', value: grant.publisher ?? grant.funder },
          ]}
        />
      </Panel>
      {!grant.toIndividual && grant.recipient !== null && (
        <Panel title={`Other grants to ${grant.recipient}`}>
          <DataTable
            caption={`Other grants on record to ${grant.recipient}`}
            captionHidden
            columns={others}
            rows={grant.others}
            rowKey={(row) => row.id}
            empty="None on record. They may still have some: not every funder publishes its grants."
          />
        </Panel>
      )}
      <Credits credits={[grant.source]} />
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadGrant, useParam('grantId'));
  return (
    <WhenLoaded state={state} label="Loading the grant" retry={retry}>
      {(grant) => <GrantView grant={grant} />}
    </WhenLoaded>
  );
}

export default function GrantPage() {
  return (
    <Gate permission="atlas.map.read" title="Grant">
      <Page />
    </Gate>
  );
}
