// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every question a round asks, to read, print or share before starting. It
// is the published form, with what only some people are asked marked as such.

import type { FormDefinition, FormField } from '@pixel-scientists/domain/forms';
import { getOpenRound } from '@pixel-scientists/grants/contracts';
import type { OpenRoundDetail } from '@pixel-scientists/grants/contracts';
import { Link, buttonLook, useParams } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { homeCrumb } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { PROGRAMMES_PATH, programmePath, startApplicationPath } from '../paths.ts';
import { ELIGIBILITY_SCREEN, screensOf } from './form.ts';
import type { Screen } from './form.ts';
import { ApplyPage, ApplyScreen, Block, Paragraphs, PrintButton } from './parts.tsx';
import type { View } from './parts.tsx';
import { answerKind, askedWhen, partsOf, totalsHeld } from './questionWords.ts';

const TITLE = 'Questions you will answer';
const programmes = { label: 'Programmes you can apply to', to: PROGRAMMES_PATH };

function Asked({ definition, field }: { definition: FormDefinition; field: FormField }) {
  const when = askedWhen(definition, field.conditions);
  if (field.type === 'content') {
    return (
      <li className="flex flex-col gap-1 py-4 text-muted print:break-inside-avoid">
        <Paragraphs text={field.body} />
        {when !== null && <p className="text-body">{when}</p>}
      </li>
    );
  }
  const parts = partsOf(field);
  return (
    <li className="flex flex-col gap-1 py-4 print:break-inside-avoid">
      <p className="font-semibold text-ink [overflow-wrap:anywhere]">
        {field.label}{' '}
        <span className="font-normal text-muted">({field.required ? 'required' : 'optional'})</span>
      </p>
      {field.hint !== undefined && <p className="max-w-prose text-body text-ink">{field.hint}</p>}
      <p className="text-body text-muted">{answerKind(field)}</p>
      {parts.length > 0 && (
        <ul className="flex list-disc flex-col gap-0.5 pl-5 text-body text-muted">
          {parts.map((part) => (
            <li key={part}>{part}</li>
          ))}
        </ul>
      )}
      {totalsHeld(definition, field).map((words) => (
        <p key={words} className="max-w-prose text-body text-muted">
          {words}
        </p>
      ))}
      {when !== null && <p className="max-w-prose text-body text-muted">{when}</p>}
      {'eligibility' in field && field.eligibility !== undefined && (
        <p className="max-w-prose text-body text-ink">{field.eligibility.explanation}</p>
      )}
    </li>
  );
}

function Section({ definition, screen }: { definition: FormDefinition; screen: Screen }) {
  const section = definition.sections.find(({ id }) => id === screen.id);
  const when = section === undefined ? null : askedWhen(definition, section.conditions);
  return (
    <Block title={screen.title}>
      {screen.id !== ELIGIBILITY_SCREEN && screen.introduction !== undefined && (
        <Paragraphs text={screen.introduction} />
      )}
      {when !== null && <p className="max-w-prose text-body text-muted">{when}</p>}
      <ul role="list" className="divide-y divide-divider border-y border-divider">
        {screen.fields.map((field) => (
          <Asked key={field.id} definition={definition} field={field} />
        ))}
      </ul>
    </Block>
  );
}

function questionsView(round: OpenRoundDetail): View {
  const { definition } = round.form;
  return {
    heading: {
      title: TITLE,
      about: `${round.programme.title}, ${round.title}`,
      breadcrumbs: [
        homeCrumb,
        programmes,
        { label: round.programme.title, to: programmePath(round.id) },
        { label: 'Questions' },
      ],
      intro: (
        <p>
          Everything {round.programme.title} asks, so you can get your answers ready or share it
          with somebody. You write your answers once you start.
        </p>
      ),
    },
    body: (
      <>
        <PrintButton />
        {screensOf(definition).map((screen) => (
          <Section key={screen.id} definition={definition} screen={screen} />
        ))}
        <div className="print:hidden">
          <Link to={startApplicationPath(round.id)} {...buttonLook('primary', 'w-full sm:w-auto')}>
            Start application
          </Link>
        </div>
      </>
    ),
  };
}

function Questions() {
  const { roundId = '' } = useParams();
  const load = useCallback(() => callApi(getOpenRound, { params: { roundId } }), [roundId]);
  const { read, retry } = useRead(load);
  return (
    <ApplyPage
      read={read}
      retry={retry}
      loading={{ title: TITLE, breadcrumbs: [homeCrumb, programmes, { label: 'Questions' }] }}
      missing={{
        text: 'This programme is not taking applications. It may have closed.',
        to: PROGRAMMES_PATH,
        link: 'See programmes you can apply to',
      }}
      view={questionsView}
    />
  );
}

/** Every question of a round: `/programmes/:roundId/questions`. */
export default function QuestionsPage() {
  return (
    <ApplyScreen>
      <Questions />
    </ApplyScreen>
  );
}
