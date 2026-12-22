// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where linked documents and historic files live in the console, how their
// states read, and the calls their screens make.

import { formatNumber } from '@pixel-scientists/domain/platform';
import { apiBasePath, call } from '@pixel-scientists/domain/api';
import { fileRefusalMessages, fileRefusals } from '@pixel-scientists/domain/files';
import type { TagTone } from '@pixel-scientists/ui';

import {
  downloadHistoricFile,
  getDocumentHosts,
  listDocuments,
  listHistoricImports,
  listHistoricRows,
} from '../../contracts/index.ts';
import type { DocumentRecord, HistoricState } from '../../contracts/index.ts';

export const DOCUMENTS_PATH = '/documents';

export const historicImportPath = (importId: string) => `${DOCUMENTS_PATH}/imports/${importId}`;

export const historicStateWords: Record<HistoricState, string> = {
  waiting: 'Waiting for its file',
  stored: 'Stored',
  refused: 'File refused',
  unmatched: 'No record matched',
};

export const historicStateTones: Record<HistoricState, TagTone> = {
  waiting: 'info',
  stored: 'success',
  refused: 'danger',
  unmatched: 'warning',
};

/** Why the file store refused a file, in words, by its refusal code. */
export function refusalWords(code: string | null): string {
  const known = fileRefusals.find((refusal) => refusal === code);
  return known === undefined
    ? 'The file could not be stored. Try it again.'
    : fileRefusalMessages[known];
}

export const historicFileHref = (documentId: string) =>
  `${apiBasePath}${downloadHistoricFile.path.replace(':documentId', encodeURIComponent(documentId))}`;

/** A size in bytes as people say it, such as 2.4 MB. */
export function sizeText(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes < 1024) return `${String(bytes)} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${formatNumber(bytes / (1024 * 1024), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

/** A record as the documents query names it, from a key that does not change identity. */
export function recordFromKey(key: string): DocumentRecord {
  const [kind, id = ''] = key.split(':');
  return kind === 'programme'
    ? { programme: id }
    : kind === 'submission'
      ? { submission: id }
      : { organisation: id };
}

export const loadDocuments = (key: string) => call(listDocuments, { query: recordFromKey(key) });

export const loadHosts = () => call(getDocumentHosts, {});

export const loadHistoricImports = () => call(listHistoricImports, {});

export const loadHistoricRows = (importId: string, state?: HistoricState, after?: number) =>
  call(listHistoricRows, {
    params: { importId },
    query: { ...(state !== undefined && { state }), ...(after !== undefined && { after }) },
  });
