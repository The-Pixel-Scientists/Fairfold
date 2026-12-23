// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  FormField,
  PageHeader,
  Select,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { fitDecisions, fundShows } from '../contracts/index.ts';
import { options } from './Fields.tsx';
import { Find } from './Find.tsx';
import { FundDialog } from './FundDialog.tsx';
import { fundChoices, loadFunderNames, loadFunds, loadSettings } from './loaders.ts';
import { Gate, More } from './Page.tsx';
import { FundTable } from './parts.tsx';
import { FINDER_PATH, fundPath } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { useListChoices } from './useListChoices.ts';
import { usePages } from './usePages.ts';
import { count, decisionWords } from './words.ts';

const showWords = {
  open: 'Open now',
  closing: 'Closing soon',
  later: 'Not open yet',
  closed: 'Closed',
  archived: 'No longer followed',
} as const satisfies Record<(typeof fundShows)[number], string>;

const loadNames = async () => {
  const [{ funders }, { currency }] = await Promise.all([loadFunderNames(), loadSettings()]);
  return { funders, currency };
};

function Page() {
  const manage = useCan('finder.bids.manage');
  const navigate = useNavigate();
  const { choices, key, change } = useListChoices(fundChoices);
  const { state, items, more, retry } = usePages(loadFunds, key);
  const { state: names } = useLoad(loadNames);
  const [adding, setAdding] = useState(false);
  const funders = names.status === 'ready' ? names.value.funders : [];
  return (
    <>
      <PageHeader
        title="Funds"
        description="What your funders have open, when it closes, and whether it fits."
        breadcrumbs={[{ label: 'Bid Manager', to: FINDER_PATH }, { label: 'Funds' }]}
        actions={
          manage &&
          names.status === 'ready' && (
            <Button
              variant="primary"
              onClick={() => {
                setAdding(true);
              }}
            >
              Add a fund
            </Button>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <Find
        label="Search funds"
        hint="By fund or funder."
        onFind={(search) => {
          change({ search });
        }}
      />
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <FormField id="show" label="Show">
          <Select
            value={choices.show ?? ''}
            onChange={(event) => {
              const { value } = event.currentTarget;
              change({ show: fundShows.find((each) => each === value) });
            }}
          >
            <option value="">Every fund followed</option>
            {fundShows.map((value) => (
              <option key={value} value={value}>
                {showWords[value]}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="decision" label="After the fit check">
          <Select
            value={choices.decision ?? ''}
            onChange={(event) => {
              const { value } = event.currentTarget;
              change({
                decision: ([...fitDecisions, 'none'] as const).find((each) => each === value),
              });
            }}
          >
            <option value="">Anything</option>
            {fitDecisions.map((value) => (
              <option key={value} value={value}>
                {decisionWords[value]}
              </option>
            ))}
            <option value="none">Not checked</option>
          </Select>
        </FormField>
        <FormField id="funder" label="Funder">
          <Select
            className="max-w-72"
            value={choices.funder ?? ''}
            onChange={(event) => {
              change({ funder: event.currentTarget.value });
            }}
          >
            <option value="">Any funder</option>
            {options(funders)}
          </Select>
        </FormField>
      </div>
      <WhenLoaded state={state} label="Loading funds" retry={retry}>
        {({ total }) => (
          <>
            <p role="status" className="text-body text-muted">
              {count(total, 'fund')}
              {choices.search === undefined ? '' : ` matching “${choices.search}”`}
            </p>
            <FundTable caption="Funds that match" funds={items} empty="No funds match." />
            {more !== null && (
              <More pending={more.pending} problem={more.problem} onMore={more.read} />
            )}
          </>
        )}
      </WhenLoaded>
      {adding && names.status === 'ready' && (
        <FundDialog
          funders={funders}
          currency={names.value.currency}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={({ id }) => {
            navigate(fundPath(id));
          }}
        />
      )}
    </>
  );
}

export default function FundsPage() {
  return (
    <Gate permission="finder.bids.read" title="Funds">
      <Page />
    </Gate>
  );
}
