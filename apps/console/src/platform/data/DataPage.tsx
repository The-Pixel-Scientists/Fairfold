// SPDX-License-Identifier: AGPL-3.0-or-later

import { ThreeSixtyGivingSection } from '@pixel-scientists/grants/console';
import {
  AccessAdvice,
  EmptyState,
  LoadingState,
  PageHeader,
  PageHeading,
  useCan,
} from '@pixel-scientists/ui';
import { Suspense, useState } from 'react';

import { FeedsSection } from './FeedsSection.tsx';
import { PersonalDataSection } from './PersonalDataSection.tsx';
import { SourcesSection } from './SourcesSection.tsx';
import { WarehouseSection } from './WarehouseSection.tsx';

/** What goes out to other tools and what comes back: the 360Giving file, the warehouse snapshot and feeds, and figures, each for those who may see it. */
export default function DataPage() {
  const threeSixtyGiving = useCan('grants.data.export');
  const warehouse = useCan('platform.warehouse.export');
  const feeds = useCan('platform.warehouse_feeds.manage');
  const [feedsArchived, setFeedsArchived] = useState(0);
  if (!threeSixtyGiving && !warehouse && !feeds) {
    return (
      <div className="flex flex-col gap-stack">
        <PageHeading>Data</PageHeading>
        <EmptyState title="You cannot download data">
          <AccessAdvice />
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Data"
        description="Download your data in open formats, or keep your own warehouse up to date. Only awards you have released are included, and personal details stay out unless your organisation chooses to send them to its warehouse."
      />
      {threeSixtyGiving && (
        <Suspense
          fallback={
            <LoadingState label="Loading the 360Giving file" className="rounded-lg bg-surface" />
          }
        >
          <ThreeSixtyGivingSection />
        </Suspense>
      )}
      {warehouse && <WarehouseSection />}
      {feeds && (
        <FeedsSection
          onArchived={() => {
            setFeedsArchived((count) => count + 1);
          }}
        />
      )}
      {feeds && <SourcesSection key={feedsArchived} />}
      {feeds && <PersonalDataSection />}
    </div>
  );
}
