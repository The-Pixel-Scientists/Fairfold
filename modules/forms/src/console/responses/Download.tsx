// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form's responses as a spreadsheet (issue 187): one row per response that
// matches the filters and is not marked as spam, one column per question
// staff may read. The server records the download as a sensitive read of the
// form before it answers, so no file is made unless the read was recorded.
// Aggregate-only answers are never in it. Where people signed in to answer,
// it says who they are.

import { call } from '@pixel-scientists/domain/api';
import {
  formatNumber,
  csvDay,
  csvMoment,
  csvText,
  formatMoney,
  type CsvCell,
} from '@pixel-scientists/domain/platform';
import { asProblem, Button, foldText, useTenantTimeZone, useWording } from '@pixel-scientists/ui';
import { useState } from 'react';

import { exportResponses, MAX_SUMMARY_RESPONSES } from '../../contracts/index.ts';
import type { FollowUpState, ResponseExport } from '../../contracts/index.ts';
import { followUpKeys, nameOf, placeWords, routeWords, spamWords } from '../words.ts';
import type { Filters } from './filters.ts';
import { queryOf } from './filters.ts';

type Field = ResponseExport['fields'][number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One answer as words in a cell. */
export function answerCell(field: Field, value: unknown): CsvCell {
  if (value === undefined || value === null) return '';
  const label = (option: unknown) =>
    field.options.find((each) => each.value === option)?.label ?? String(option);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    if (field.type === 'file') return 'File attached';
    return field.options.length > 0 ? label(value) : value;
  }
  if (Array.isArray(value)) {
    if (field.type === 'table') return `${String(value.length)} rows`;
    return value.map(label).join('; ');
  }
  if (isRecord(value)) {
    if (typeof value['amountMinor'] === 'number' && typeof value['currency'] === 'string') {
      return formatMoney({
        amountMinor: value['amountMinor'],
        currency: value['currency'] as Parameters<typeof formatMoney>[0]['currency'],
      });
    }
    return Object.values(value)
      .filter((part) => typeof part === 'string' && part !== '')
      .join(', ');
  }
  return '';
}

/** The CSV text of a download. */
export function downloadText(
  download: ResponseExport,
  zone: string,
  /** The funder's words for how far each has got, or null for a form nobody follows up. */
  followUpWords: Record<FollowUpState, string> | null = null,
  /** Whether the form has a limited number of places. */
  limited = false,
): string {
  // A form nobody signs in to answer has nobody to name.
  const signedIn = download.responses.some(({ personId }) => personId !== null);
  return csvText(
    [
      'Received',
      'Version',
      'How sent',
      'State',
      ...(signedIn ? ['Sent by', 'Their email address'] : []),
      ...(limited ? ['Place'] : []),
      ...(followUpWords === null ? [] : ['Follow-up', 'Who has it']),
      ...download.fields.map((field) => field.label),
    ],
    download.responses.map((response) => [
      // A date and time a spreadsheet reads and sorts, where the funder is.
      csvMoment(response.submittedAt, zone),
      response.version,
      routeWords[response.route],
      response.spamReason === null
        ? response.sentWithoutCheck
          ? 'Sent without the browser check'
          : 'Received'
        : `Spam: ${spamWords[response.spamReason]}`,
      ...(signedIn ? [response.respondent?.name ?? '', response.respondent?.email ?? ''] : []),
      ...(limited ? [placeWords[response.place]] : []),
      ...(followUpWords === null
        ? []
        : [
            followUpWords[response.followUp],
            response.assignedTo === null ? '' : nameOf(response.assignedTo.name),
          ]),
      ...download.fields.map((field) => answerCell(field, response.answers[field.fieldId])),
    ]),
  );
}

function saveText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * `responses-volunteer-sign-up-2026-12-29.csv`: the form's title in plain
 * letters, so two forms' files saved on one day do not share a name.
 */
export function responsesFileName(title: string, day: string): string {
  const slug = foldText(title)
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-|-$/g, '');
  return `responses-${slug === '' ? '' : `${slug}-`}${day}.csv`;
}

/** Downloads the responses that match the filters, with the answers staff may read. */
export function DownloadResponses({
  formId,
  title,
  filters,
  followedUp,
  limited,
}: {
  formId: string;
  /** The form's title, which names the file. */
  title: string;
  filters: Filters;
  followedUp: boolean;
  limited: boolean;
}) {
  const word = useWording();
  const zone = useTenantTimeZone();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  async function download() {
    if (busy) return;
    setBusy(true);
    setNote('');
    try {
      const found = await call(exportResponses, {
        params: { formId },
        query: queryOf(filters, zone),
      });
      saveText(
        responsesFileName(title, csvDay(new Date(), zone)),
        downloadText(
          found,
          zone,
          followedUp
            ? {
                new: word(followUpKeys.new),
                in_hand: word(followUpKeys.in_hand),
                done: word(followUpKeys.done),
              }
            : null,
          limited,
        ),
      );
      setNote(
        found.more
          ? `Downloaded the newest ${formatNumber(MAX_SUMMARY_RESPONSES)} responses. Narrow the dates to download the rest.`
          : `Downloaded ${formatNumber(found.responses.length)} ${found.responses.length === 1 ? 'response' : 'responses'}.`,
      );
    } catch (error) {
      setNote(asProblem(error)?.detail ?? 'The download did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        onClick={() => {
          void download();
        }}
        disabled={busy}
      >
        Download responses (CSV)
      </Button>
      <p role="status" className="text-sm text-muted">
        {note}
      </p>
    </div>
  );
}
