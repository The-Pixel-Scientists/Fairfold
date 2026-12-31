// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A candidate's references (ADR 0095): who has been asked, what came back,
// and asking someone else. Only members who manage candidates see it.

import { call } from '@pixel-scientists/domain/api';
import { Notice, useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { References as Listed } from '@pixel-scientists/ui/tool';

import {
  askForReference,
  askForReferenceAgain,
  MAX_ASKS,
  MAX_REFERENCES,
  REFERENCE_DAYS,
  removeReference,
  removeNamedReferee,
} from '../contracts/index.ts';
import { loadReferences } from './loaders.ts';
import { RECRUITMENT_SETTINGS_PATH } from './paths.ts';

const limits = { references: MAX_REFERENCES, asks: MAX_ASKS, days: REFERENCE_DAYS };

export function References({ candidateId, mayAsk }: { candidateId: string; mayAsk: boolean }) {
  const configure = useCan('people.settings.manage');
  const { state, retry } = useLoad(loadReferences, candidateId);
  return (
    <WhenLoaded state={state} label="Loading the references" retry={retry}>
      {(list) => (
        <>
          {list.sameName.length > 0 && (
            <Notice tone="warning" title="A referee has the candidate’s own name">
              {`${list.sameName.join(', ')}. Check who they are before you rely on what they say.`}
            </Notice>
          )}
          <Listed
            key={candidateId}
            who="candidate"
            about="What a referee says is shown only to people who manage candidates. It is given in confidence, so the candidate does not see it here, and it is deleted with their application."
            example="their manager at an earlier job"
            initial={list}
            mayAsk={mayAsk}
            limits={limits}
            settings={
              configure ? { to: RECRUITMENT_SETTINGS_PATH, label: 'Recruitment’s settings' } : null
            }
            ask={(body, options, named) =>
              call(
                askForReference,
                {
                  params: { candidateId },
                  body: { ...body, ...(named === null ? {} : { candidateRefereeId: named.id }) },
                },
                options,
              )
            }
            askAgain={(referenceId) =>
              call(askForReferenceAgain, { params: { candidateId, referenceId } })
            }
            remove={(referenceId) =>
              call(removeReference, { params: { candidateId, referenceId } })
            }
            takeOut={(refereeId) =>
              call(removeNamedReferee, { params: { candidateId, refereeId } })
            }
          />
        </>
      )}
    </WhenLoaded>
  );
}
