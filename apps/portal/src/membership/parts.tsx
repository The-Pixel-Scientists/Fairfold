// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a member's own pages share: their frame, how a price is said, and the
// words for where a membership stands.

import { formatDay, formatGradePrice, formatPrice } from '@pixel-scientists/membership/contracts';
import type { GradeOnOffer, MyCharge, MyMembership } from '@pixel-scientists/membership/contracts';
import { Tag } from '@pixel-scientists/ui';
import type { BreadcrumbItem, TagTone } from '@pixel-scientists/ui';

import { startCrumb } from '../own/parts.tsx';
import { ReadPage } from '../party/parts.tsx';
import type { ReadPageProps } from '../party/parts.tsx';
import { MY_MEMBERSHIP_PATH } from '../paths.ts';

export const membershipCrumb: BreadcrumbItem = {
  label: 'Your membership',
  to: MY_MEMBERSHIP_PATH,
};

/** One of a member's own pages. Your membership itself sits above the rest. */
export function MemberPage<T>({
  top = false,
  ...page
}: Omit<ReadPageProps<T>, 'breadcrumbs'> & { top?: boolean }) {
  return (
    <ReadPage
      {...page}
      breadcrumbs={[startCrumb, ...(top ? [] : [membershipCrumb]), { label: page.title }]}
    />
  );
}

/** What a grade costs, with any fee to join: "£96.00 a year, and £20.00 to join". */
export const priceWords = (
  grade: Pick<GradeOnOffer, 'priceMinor' | 'joiningMinor' | 'months'>,
  currency: string,
): string =>
  grade.joiningMinor === 0
    ? formatGradePrice(grade, currency)
    : `${formatGradePrice(grade, currency)}, and ${formatPrice(grade.joiningMinor, currency)} to join`;

type Said = Readonly<{ tone: TagTone; words: string }>;

/** Where a membership stands, as its member reads it. */
export const standingWords: Readonly<Record<MyMembership['standing'], Said>> = {
  applying: { tone: 'info', words: 'Applying' },
  unpaid: { tone: 'warning', words: 'Starts once you have paid' },
  current: { tone: 'success', words: 'Up to date' },
  late: { tone: 'warning', words: 'Time to renew' },
  over: { tone: 'danger', words: 'Out of date' },
  lapsed: { tone: 'neutral', words: 'Lapsed' },
  left: { tone: 'neutral', words: 'You have left' },
  refused: { tone: 'neutral', words: 'Not accepted' },
};

const chargeWords = ({ status, overdue, paidMinor, dueOn }: MyCharge): Said => {
  if (status === 'paid') return { tone: 'success', words: 'Paid' };
  if (status !== 'open') return { tone: 'neutral', words: 'Nothing to pay' };
  if (overdue) return { tone: 'danger', words: `Was due by ${formatDay(dueOn)}` };
  return { tone: paidMinor > 0 ? 'info' : 'warning', words: `Due by ${formatDay(dueOn)}` };
};

/** Amounts asked for or settled, each with what it was for. */
export function Charges({ charges }: { charges: readonly MyCharge[] }) {
  return (
    <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
      {charges.map((charge) => {
        const { tone, words } = chargeWords(charge);
        const open = charge.status === 'open';
        return (
          <li
            key={charge.id}
            className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
          >
            <div className="flex min-w-0 flex-col items-start gap-1">
              <p className="text-body text-ink [overflow-wrap:anywhere]">{charge.words}</p>
              {charge.settledOn !== null && charge.status === 'paid' ? (
                <p className="text-sm text-muted">{`Paid ${formatDay(charge.settledOn)}`}</p>
              ) : (
                <Tag tone={tone}>{words}</Tag>
              )}
            </div>
            <p className="shrink-0 text-body font-semibold text-ink tabular-nums">
              {formatPrice(open ? charge.owedMinor : charge.amountMinor, charge.currency)}
              {open && charge.paidMinor > 0 && (
                <span className="font-normal text-muted">
                  {` left of ${formatPrice(charge.amountMinor, charge.currency)}`}
                </span>
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/** What a part of the page needs them to do. */
export const highlighted = 'rounded-lg border border-divider bg-info-soft p-5 sm:p-6';
