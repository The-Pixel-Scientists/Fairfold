// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { SlotList } from '../contracts/index.ts';
import { InterviewTimes } from './InterviewTimes.tsx';
import { loadInterviews } from './loaders.ts';
import { Gate } from './Page.tsx';
import { SectionNav } from './SectionNav.tsx';

function List({ initial, reload }: { initial: SlotList; reload: () => void }) {
  const [list, setList] = useState(initial);
  const [now] = useState(() => Date.now());
  return (
    <InterviewTimes
      list={list}
      now={now}
      onSaved={() => {
        // The change was answered with one job's times; this list is every job's.
        loadInterviews('').then(setList, reload);
      }}
      empty="No interviews to come. Add times on a job’s own page, under Interviews."
    />
  );
}

function Body() {
  const { state, retry } = useLoad(loadInterviews, '');
  return (
    <WhenLoaded state={state} label="Loading interviews" retry={retry}>
      {(list) => <List initial={list} reload={retry} />}
    </WhenLoaded>
  );
}

export default function InterviewsPage() {
  return (
    <Gate permission="people.candidates.read" title="Interviews">
      <PageHeader
        title="Interviews"
        description="Every interview to come, for every job, and those over with who came still to record."
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
