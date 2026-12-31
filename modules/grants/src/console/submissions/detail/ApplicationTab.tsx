// SPDX-License-Identifier: AGPL-3.0-or-later

import { fileTypeLabels } from '@pixel-scientists/domain/files';
import { canSee, tableTotals, visibleFields } from '@pixel-scientists/domain/forms';
import { formatMoney } from '@pixel-scientists/domain/platform';
import { AnswerView } from '@pixel-scientists/ui';
import type { AnswerHelpers } from '@pixel-scientists/ui';

import type { AttachmentView, Submission } from '../../../contracts/index.ts';
import { formatMoment } from '../../programme/format.ts';
import { downloadHref } from '../loaders.ts';

export const helpers: AnswerHelpers = { formatMoney, tableTotals, fileTypeLabels };

/** The answers by section, read only, as staff may see them on the form version the applicant used. */
export function ApplicationTab({
  submission,
  files,
}: {
  submission: Submission;
  files: readonly AttachmentView[];
}) {
  const { definition, version } = submission.form;
  const visible = visibleFields(definition, submission.answers).filter((field) =>
    canSee(field, 'staff'),
  );
  return (
    <div className="flex flex-col gap-5">
      <p className="max-w-prose text-body text-muted">
        {submission.answersChangedAt === undefined
          ? `What was submitted on ${formatMoment(submission.submittedAt)}, on version ${String(version)} of the form.`
          : `What the application said from ${formatMoment(submission.answersChangedAt)}, after changes, on version ${String(version)} of the form. It was first submitted on ${formatMoment(submission.submittedAt)}, and "Changes from the applicant" has what it said before.`}
        {submission.withApplicant === true &&
          ' The applicant is changing it now, and you will see their changes once they send them.'}
      </p>
      <AnswerView
        sections={definition.sections}
        visible={visible}
        answers={submission.answers}
        helpers={helpers}
        files={files}
        hrefFor={(id) => downloadHref(submission.id, id)}
        noFiles="No files uploaded"
        headingLevel="h2"
      />
    </div>
  );
}
