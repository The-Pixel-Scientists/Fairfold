// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';

import { AwardSection } from './AwardSection.tsx';
import { BudgetSection } from './BudgetSection.tsx';
import { CountriesSection } from './CountriesSection.tsx';
import { PaymentsSection } from './PaymentsSection.tsx';
import { SpendHistorySection } from './SpendHistorySection.tsx';

/**
 * A submission's project budget, the grantee's spending over time, its
 * countries and, once it has an award,
 * its payment schedule, agreement, conditions, variations and closeout. A
 * change to the schedule in one panel reads the other again.
 */
export function FinanceTab({ submissionId }: { submissionId: string }) {
  const [payments, setPayments] = useState(0);
  const [award, setAward] = useState(0);
  return (
    <div className="flex flex-col gap-5">
      <BudgetSection submissionId={submissionId} />
      <SpendHistorySection submissionId={submissionId} />
      <CountriesSection submissionId={submissionId} />
      <PaymentsSection
        key={`payments-${String(payments)}`}
        submissionId={submissionId}
        onChanged={() => {
          setAward((count) => count + 1);
        }}
      />
      <AwardSection
        key={`award-${String(award)}`}
        submissionId={submissionId}
        onSchedule={() => {
          setPayments((count) => count + 1);
        }}
      />
    </div>
  );
}
