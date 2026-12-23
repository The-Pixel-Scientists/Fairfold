// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a person's page in CRM: whether they volunteer, in what, and the time
// they have given. Shown only once they have.

import { Link, Panel, SummaryList, Tag, useLoad } from '@pixel-scientists/ui';
import { counted } from '@pixel-scientists/ui/tool';

import { formatDay, wholeHours } from '../contracts/index.ts';
import { loadPerson } from './loaders.ts';
import { volunteerPath } from './paths.ts';
import { stageTones } from './words.ts';

export function PersonVolunteeringPanel({ personId }: { personId: string }) {
  const { state } = useLoad(loadPerson, personId);
  if (state.status !== 'ready' || state.value === null) return null;
  const volunteer = state.value;
  return (
    <Panel
      title="Volunteering"
      actions={<Link to={volunteerPath(volunteer.id)}>Their volunteering</Link>}
    >
      <SummaryList
        items={[
          {
            term: volunteer.leftOn === null ? 'Since' : 'From and to',
            value:
              volunteer.leftOn === null
                ? formatDay(volunteer.sinceOn)
                : `${formatDay(volunteer.sinceOn)} to ${formatDay(volunteer.leftOn)}`,
          },
          {
            term: 'Roles now',
            value:
              volunteer.roles.length === 0 ? (
                'None'
              ) : (
                <ul className="flex flex-col gap-1">
                  {volunteer.roles.map(({ id, title, stage }) => (
                    <li key={id} className="flex flex-wrap items-center gap-2">
                      {title}
                      <Tag tone={stageTones[stage.kind]}>{stage.name}</Tag>
                    </li>
                  ))}
                </ul>
              ),
          },
          { term: 'Time given in the last year', value: wholeHours(volunteer.minutesLastYear) },
          ...(volunteer.missing === 0
            ? []
            : [
                {
                  term: 'References and checks',
                  value: `${counted(volunteer.missing, 'thing', 'things')} to see to`,
                },
              ]),
        ]}
      />
    </Panel>
  );
}
