// SPDX-License-Identifier: AGPL-3.0-or-later

import { DataTable, PageHeader, WhenLoaded } from '@pixel-scientists/ui';
import { useState } from 'react';

import { Choices } from './Choices.tsx';
import { Credits } from './Credits.tsx';
import { Find } from './Find.tsx';
import { grantColumns } from './grantColumns.tsx';
import { loadGrants } from './loaders.ts';
import { Gate, LinkButton, More } from './Page.tsx';
import { ATLAS_PATH, MAP_PATH, withChoices } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { useChoices } from './useChoices.ts';
import { usePages } from './usePages.ts';

const columns = grantColumns();

function Page() {
  const { choices, change, search } = useChoices();
  const [words, setWords] = useState('');
  const { state, items, more, retry } = usePages(loadGrants, JSON.stringify({ search, words }));
  return (
    <>
      <PageHeader
        title="Grants"
        description="Every grant other funders have published, newest first. A grant to a person never says who."
        breadcrumbs={[{ label: 'Funding Map', to: ATLAS_PATH }, { label: 'Grants' }]}
        actions={<LinkButton to={withChoices(MAP_PATH, choices)}>Show these on the map</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading grants" retry={retry}>
        {({ from, to, credits }) => (
          <>
            <Find
              label="Search grants"
              hint="Words in what a grant is for, or part of a recipient's name."
              onFind={setWords}
            />
            <Choices choices={choices} change={change} from={from} to={to} />
            <DataTable
              caption="Grants from other funders, newest first"
              captionHidden
              columns={columns}
              rows={items}
              rowKey={(row) => row.id}
              empty="No grants match. Try fewer choices, or more years."
            />
            {more !== null && (
              <More pending={more.pending} problem={more.problem} onMore={more.read} />
            )}
            <Credits credits={credits} />
          </>
        )}
      </WhenLoaded>
    </>
  );
}

export default function GrantsPage() {
  return (
    <Gate permission="atlas.map.read" title="Grants">
      <Page />
    </Gate>
  );
}
