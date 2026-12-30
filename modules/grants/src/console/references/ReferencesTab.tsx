// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An application's references (ADR 0117), on its own tab: who the applicant
// named, who has been asked and what came back. Reviewers do not see it.

import { call } from '@pixel-scientists/domain/api';
import { useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { References } from '@pixel-scientists/ui/tool';

import {
  askReferee,
  askRefereeAgain,
  MAX_APPLICANT_REFERENCES,
  MAX_REFEREE_LINKS,
  REFEREE_LINK_DAYS,
  REFEREE_REMINDER_DAYS,
  removeApplicantReference,
  removeNamedReferee,
} from '../../contracts/index.ts';
import { loadApplicantReferences } from './loaders.ts';
import { REFERENCE_QUESTIONS_PATH } from './paths.ts';

const limits = {
  references: MAX_APPLICANT_REFERENCES,
  asks: MAX_REFEREE_LINKS,
  days: REFEREE_LINK_DAYS,
};

export function ReferencesTab({ submissionId }: { submissionId: string }) {
  const configure = useCan('grants.programmes.manage');
  const { state, retry } = useLoad(loadApplicantReferences, submissionId);
  return (
    <WhenLoaded state={state} label="Loading the references" retry={retry}>
      {(list) => (
        <References
          key={submissionId}
          who="applicant"
          about="What a referee says is shown only to people who process applications. Reviewers and the applicant do not see it here. It is deleted if the applicant’s details are erased."
          example="a partner on an earlier project"
          initial={list}
          mayAsk={list.open}
          over={!list.open}
          mustTell
          tellsProject
          remindsDays={REFEREE_REMINDER_DAYS}
          {...(list.wanted === 0
            ? {}
            : {
                wanted: `This round asks each applicant to name ${list.wanted === 1 ? '1 person' : `${String(list.wanted)} people`}.`,
              })}
          limits={limits}
          settings={
            configure ? { to: REFERENCE_QUESTIONS_PATH, label: 'Reference questions' } : null
          }
          ask={(body, options, named) =>
            call(
              askReferee,
              {
                params: { submissionId },
                body: { ...body, ...(named === null ? {} : { namedRefereeId: named.id }) },
              },
              options,
            )
          }
          askAgain={(referenceId) =>
            call(askRefereeAgain, { params: { submissionId, referenceId } })
          }
          remove={(referenceId) =>
            call(removeApplicantReference, { params: { submissionId, referenceId } })
          }
          takeOut={(refereeId) => call(removeNamedReferee, { params: { submissionId, refereeId } })}
        />
      )}
    </WhenLoaded>
  );
}
