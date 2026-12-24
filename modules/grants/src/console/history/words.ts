// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where grants history lives in the console (#215), how its states read, the
// calls its screens make, and the file a person chose, kept in memory while
// they move from starting an import to running it.

import { call } from '@pixel-scientists/domain/api';
import type { TagTone } from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  getHistoryImport,
  listHistoryImports,
  listHistoryPayments,
  listHistoryRows,
} from '../../contracts/index.ts';
import type { HistoryFile, HistoryRowState } from '../../contracts/index.ts';

export const HISTORY_PATH = '/history';

export const historyImportPath = (importId: string) => `${HISTORY_PATH}/${importId}`;

export const historyStateWords: Record<HistoryRowState, string> = {
  ready: 'Ready to load',
  problem: 'Has a problem',
  loaded: 'Loaded',
  known: 'Already in Fairfold',
};

export const historyStateTones: Record<HistoryRowState, TagTone> = {
  ready: 'info',
  problem: 'warning',
  loaded: 'success',
  known: 'neutral',
};

export const count = (value: number) => formatNumber(value);

export const loadHistoryImports = () => call(listHistoryImports, {});

export const loadHistoryImport = (importId: string) =>
  call(getHistoryImport, { params: { importId } });

export const loadHistoryRows = (importId: string, state?: HistoryRowState, after?: number) =>
  call(listHistoryRows, {
    params: { importId },
    query: { ...(state === undefined ? {} : { state }), ...(after === undefined ? {} : { after }) },
  });

export const loadHistoryPayments = (submissionId: string) =>
  call(listHistoryPayments, { params: { submissionId } });

/** A file read in the browser, with its name. */
export interface ChosenFile extends HistoryFile {
  readonly name: string;
}

/** The file chosen when an import started, so its page can check it straight away. */
const chosen = new Map<string, ChosenFile>();

export const keepFile = (importId: string, file: ChosenFile) => {
  chosen.set(importId, file);
};

export const keptFile = (importId: string): ChosenFile | null => chosen.get(importId) ?? null;
