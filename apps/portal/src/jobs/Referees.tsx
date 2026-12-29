// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people a candidate names to give them a reference, where the job asks
// for some.

import { nameMyReferee, removeMyReferee } from '@pixel-scientists/people/contracts';
import type { MyApplication } from '@pixel-scientists/people/contracts';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import type { Change } from '../own/parts.tsx';
import { RefereeList, refereesToName } from '../own/Referees.tsx';

export function Referees({
  application,
  change,
}: {
  application: MyApplication;
  change: Change<MyApplication>;
}) {
  const { id, referees, refereesWanted: wanted } = application;
  const over = application.ended && application.kind !== 'hired';
  const left = wanted - referees.length;
  if (referees.length === 0 && (over || wanted === 0)) return null;
  const waiting = application.toDo.includes('referees');
  return (
    <Block
      title="Your referees"
      {...(waiting
        ? {
            className:
              'flex flex-col gap-4 rounded-lg border border-divider bg-info-soft p-5 sm:p-6',
          }
        : {})}
    >
      {!over && left > 0 && (
        <p className="max-w-prose text-body text-ink">
          {refereesToName(wanted, referees.length)} Check with them first. Adding them here does not
          email them, and we delete their details when we delete your application.
        </p>
      )}
      <RefereeList
        referees={referees}
        left={left}
        over={over}
        example="your manager at your last job"
        name={(body) => callApi(nameMyReferee, { params: { candidateId: id }, body })}
        takeOut={(refereeId) =>
          callApi(removeMyReferee, { params: { candidateId: id, refereeId } })
        }
        change={change}
      />
    </Block>
  );
}
