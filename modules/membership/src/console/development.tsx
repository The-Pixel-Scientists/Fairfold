// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the development pages share: the pages under it, the words for a
// year, and how far on someone is.

import { EmptyState, Meter, SectionTabs, Tag, useCan } from '@pixel-scientists/ui';
import { LinkButton } from '@pixel-scientists/ui/tool';

import { formatAmount } from '../contracts/index.ts';
import type { ReviewStatus } from '../contracts/index.ts';
import { DEVELOPMENT_PATH, MEMBERSHIP_SETTINGS_PATH, REVIEWS_PATH } from './paths.ts';
import { reviewWords } from './words.ts';

/** What members logged is read from their records, and the reviews are not. */
export const useReadsDevelopment = () => useCan('membership.records.read');

export function DevelopmentNav() {
  const reads = useReadsDevelopment();
  return (
    <SectionTabs
      label="Development pages"
      sections={[
        ...(reads ? [{ to: DEVELOPMENT_PATH, label: 'What members logged' }] : []),
        { to: REVIEWS_PATH, label: 'Reviews' },
      ]}
    />
  );
}

/** An organisation that does not record any: where to switch it on. */
export function NotRecorded() {
  const configure = useCan('membership.settings.manage');
  return (
    <EmptyState
      title="Professional development is switched off"
      action={
        configure && (
          <LinkButton to={`${MEMBERSHIP_SETTINGS_PATH}#rules-development`}>
            Go to Settings
          </LinkButton>
        )
      }
    >
      <p>
        Switch it on in Settings for members to plan their year, log what they do and add evidence
        on the portal.
      </p>
    </EmptyState>
  );
}

/** "2026", or "2026 to 2027" when the year does not start in January. */
export const yearLabel = (year: number, startsOn: string): string =>
  startsOn.slice(5) === '01-01' ? String(year) : `${String(year)} to ${String(year + 1)}`;

/** The current development year and those before it that can be read, newest first. */
export const yearsTo = (startsOn: string, back = 5): number[] =>
  Array.from({ length: back + 1 }, (_, at) => Number(startsOn.slice(0, 4)) - at);

export function Progress({
  done,
  target,
  unit,
  label,
}: {
  done: number;
  target: number | null;
  unit: string;
  label: string;
}) {
  if (target === null) {
    return <span className="text-body text-ink">{`${formatAmount(done, unit)}, no target`}</span>;
  }
  return (
    <Meter
      label={label}
      value={Math.min(done, target)}
      max={target}
      valueText={`${formatAmount(done, '')} of ${formatAmount(target, unit)}`}
      tone={done >= target ? 'success' : 'accent'}
    />
  );
}

export function ReviewTag({ status }: { status: ReviewStatus }) {
  const { label, tone } = reviewWords[status];
  return <Tag tone={tone}>{label}</Tag>;
}
