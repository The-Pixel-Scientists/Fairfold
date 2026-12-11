// SPDX-License-Identifier: AGPL-3.0-or-later

import { BudgetSection } from './BudgetSection.tsx';
import { CountriesSection } from './CountriesSection.tsx';
import { PaymentsSection } from './PaymentsSection.tsx';

/** A submission's project budget, its countries and, once it has an award, its payment schedule. */
export function FinanceTab({ submissionId }: { submissionId: string }) {
  return (
    <div className="flex flex-col gap-5">
      <BudgetSection submissionId={submissionId} />
      <CountriesSection submissionId={submissionId} />
      <PaymentsSection submissionId={submissionId} />
    </div>
  );
}
