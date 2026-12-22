// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The fellowship on its grant's page (#119): where it stands and the way to
// its own page. A grant that is not a fellowship has no panel.

import {
  buttonClassName,
  Link,
  Panel,
  SummaryList,
  Tag,
  useLoad,
  useWording,
} from '@pixel-scientists/ui';

import { fellowshipStandings } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { fellowshipPath, loadFellowship, standingTones } from './words.ts';

export function FellowshipPanel({ submissionId }: { submissionId: string }) {
  const words = useWording();
  const { state } = useLoad(loadFellowship, submissionId);
  if (state.status !== 'ready' || !state.value.applies) return null;
  const { fellowship } = state.value;
  return (
    <Panel title="Fellowship">
      <div className="flex flex-col gap-4">
        {fellowship === null ? (
          <p className="text-body text-muted">This fellowship has no host or dates yet.</p>
        ) : (
          <SummaryList
            items={[
              {
                term: 'Standing',
                value: (
                  <Tag tone={standingTones[fellowship.standing]}>
                    {fellowshipStandings[fellowship.standing]}
                  </Tag>
                ),
              },
              { term: words('fellowship.host'), value: fellowship.host?.name || 'None' },
              { term: 'First day', value: formatDate(fellowship.startsOn) },
              { term: 'Last day', value: formatDate(fellowship.endsOn) },
            ]}
          />
        )}
        <div>
          <Link to={fellowshipPath(submissionId)} className={buttonClassName('secondary')}>
            {fellowship === null ? 'Set up the fellowship' : 'Open the fellowship'}
          </Link>
        </div>
      </div>
    </Panel>
  );
}
