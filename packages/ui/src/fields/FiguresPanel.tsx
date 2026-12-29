// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures that came back from the funder's own warehouse (ADR 0130), beside a
// record's own details. Nobody can change one here, and each group says which
// source it came from and what day it is for, so a figure is never taken for
// something a colleague recorded.

import {
  formatDay,
  type Currency,
  type FigureGroup,
  type FigureTone,
} from '@pixel-scientists/domain/platform';

import { cx } from '../cx.ts';
import { formatWhen } from '../record-history/words.ts';
import { Panel } from '../layout/Panel.tsx';
import { Tag, type TagTone } from '../layout/Tag.tsx';
import { shownValue } from './shown.ts';

const tones: Readonly<Record<FigureTone, TagTone>> = {
  green: 'success',
  amber: 'warning',
  red: 'danger',
};

/** Where a group came from and how fresh it is. */
const provenance = ({ source, asOf, readAt }: FigureGroup) =>
  asOf === null
    ? `From ${source}, read on ${formatWhen(readAt)}`
    : `From ${source}, as at ${formatDay(asOf)}`;

export function FiguresPanel({
  groups,
  currency,
}: {
  readonly groups: readonly FigureGroup[];
  readonly currency: Currency;
}) {
  if (groups.length === 0) return null;
  // A grant's page shows its organisation's figures too, so it says which are which.
  const mixed = groups.some(({ about }) => about === 'grant');
  return (
    <Panel title="Figures from your warehouse">
      {groups.map((group, index) => (
        <div
          key={`${group.about} ${group.source}`}
          className={cx('flex flex-col gap-2', index > 0 && 'border-t border-divider pt-4')}
        >
          {mixed && (
            <h3 className="text-body font-medium text-ink">
              {group.about === 'grant'
                ? 'About this application or grant'
                : 'About the organisation'}
            </h3>
          )}
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(8rem,auto)_1fr]">
            {group.figures.map(({ field, value, tone }) => {
              const words = shownValue(field, value, currency);
              return (
                <div key={field.key} className="contents">
                  <dt className="text-body text-muted">{field.label}</dt>
                  <dd className="text-body break-words text-ink">
                    {tone === null ? words : <Tag tone={tones[tone]}>{words}</Tag>}
                    {field.help !== '' && (
                      <span className="mt-0.5 block text-sm text-muted">{field.help}</span>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
          <p className="text-sm text-muted">{provenance(group)}</p>
        </div>
      ))}
    </Panel>
  );
}
