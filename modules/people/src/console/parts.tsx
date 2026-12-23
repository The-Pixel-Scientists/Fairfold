// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a candidate sent and what the panel gave them, as staff and the panel
// both read it. The API has already left out what the reader may not see.

import { fileTypeLabels } from '@pixel-scientists/domain/files';
import { tableTotals, visibleFields } from '@pixel-scientists/domain/forms';
import { formatMoney } from '@pixel-scientists/domain/platform';
import { AnswerView, Tag } from '@pixel-scientists/ui';
import type { AnswerHelpers } from '@pixel-scientists/ui';
import { counted } from '@pixel-scientists/ui/tool';

import { formatInstantDay } from '../contracts/index.ts';
import type { AnswersShown, CandidateDocument, Sheet } from '../contracts/index.ts';
import { outOf, stepWords } from './words.ts';

const helpers: AnswerHelpers = { formatMoney, tableTotals, fileTypeLabels };

/** What they wrote: a message, their form's answers, or both. */
export function Sent({ message, answers }: { message: string; answers: AnswersShown | null }) {
  if (message === '' && answers === null) {
    return <p className="text-body text-muted">They sent no message or answers.</p>;
  }
  return (
    <div className="flex flex-col gap-5">
      {message !== '' && (
        <p className="max-w-prose whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">
          {message}
        </p>
      )}
      {answers !== null && (
        <>
          {answers.hidden > 0 && (
            <p className="text-sm text-muted">
              {`${counted(answers.hidden, 'answer is', 'answers are')} not shown to you.`}
            </p>
          )}
          <AnswerView
            sections={answers.definition.sections}
            visible={visibleFields(answers.definition, answers.answers)}
            answers={answers.answers}
            helpers={helpers}
            noFiles="No files"
            headingLevel="h3"
          />
        </>
      )}
    </div>
  );
}

/** The files they sent, each to download. `href` makes a file's address. */
export function Files({
  documents,
  href,
  timeZone,
}: {
  documents: readonly CandidateDocument[];
  href: (fileId: string) => string;
  timeZone: string;
}) {
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {documents.map((document) => (
        <li key={document.id} className="flex flex-col py-2 text-body">
          <a className="break-all text-link underline" href={href(document.id)} download>
            {document.name}
          </a>
          <span className="text-sm text-muted">
            {`${document.item.name}, ${fileTypeLabels[document.type]}, sent ${formatInstantDay(document.uploadedAt, timeZone)}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One person's scores, criterion by criterion, with what they wrote. */
export function SheetView({
  sheet,
  criteria,
  scoreWords,
}: {
  sheet: Sheet;
  criteria: readonly Readonly<{ id: string; name: string }>[];
  scoreWords: readonly string[];
}) {
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {criteria.flatMap((criterion) => {
          const line = sheet.scores.find(({ criterionId }) => criterionId === criterion.id);
          if (line === undefined || line.score === null) return [];
          return [
            <div key={criterion.id} className="min-w-0">
              <dt className="text-sm text-muted">{criterion.name}</dt>
              <dd className="text-body text-ink">
                <span className="font-semibold">{String(line.score)}</span>
                {`: ${scoreWords[line.score] ?? ''}`}
                {line.note !== '' && (
                  <span className="mt-1 block whitespace-pre-line text-sm">{line.note}</span>
                )}
              </dd>
            </div>,
          ];
        })}
      </dl>
      {sheet.comment !== '' && (
        <p className="max-w-prose whitespace-pre-line text-body text-ink">{sheet.comment}</p>
      )}
    </div>
  );
}

/** "Ann Panellist, 3.5 out of 4". */
export function SheetHeading({ sheet, top }: { sheet: Sheet; top: number }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-body font-semibold text-ink">
        {sheet.scorer ?? 'Someone no longer here'}
      </span>
      <Tag tone="neutral">{stepWords[sheet.step]}</Tag>
      {sheet.average !== null && (
        <span className="text-sm text-muted">{outOf(sheet.average, top)}</span>
      )}
    </span>
  );
}
