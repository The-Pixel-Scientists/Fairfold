// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';

import { confirmImport, getImport, listImportRows } from '../../contracts/index.ts';
import type { ImportConfirm, ImportRowStatus } from '../../contracts/index.ts';
import type { Page } from '../paged.ts';

export const loadJob = (importId: string) => call(getImport, { params: { importId } });

export interface RowsKey {
  readonly importId: string;
  /** Only rows the check put here, or every row. */
  readonly status: ImportRowStatus | null;
}

export async function loadRows({ importId, status }: RowsKey, cursor?: string) {
  const page = await call(listImportRows, {
    params: { importId },
    query: {
      ...(status === null ? {} : { status }),
      ...(cursor === undefined ? {} : { cursor }),
    },
  });
  return { items: page.rows, nextCursor: page.nextCursor } satisfies Page<
    (typeof page.rows)[number]
  >;
}

export const confirm = (importId: string, body: ImportConfirm, idempotencyKey: string) =>
  call(confirmImport, { params: { importId }, body }, { idempotencyKey });
