// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A list downloaded as CSV from the console (issue 174, migration 0242). The
// console builds the file from rows the member can already see and calls
// this first, so the download is on record before the file exists: a row in
// `app.list_download` and `platform.list.downloaded` with the list's key,
// the row count and the filters chosen. Search text never reaches here.

import { recordListDownload } from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../../database.ts';
import { route, type Handler } from '../../routes/register.ts';

type ListTables = {
  'app.list_download': {
    tenant_id: string;
    id: { __select__: string; __insert__: undefined; __update__: never };
    list: string;
    row_count: number;
    filters: string[];
    searched: boolean;
    created_by: string;
  };
};

const listTables = (tx: TenantTransaction) => tx.$extendTables<ListTables>();

export const recordListDownloadHandler: Handler<typeof recordListDownload> = async ({
  tx,
  context,
  input,
}) => {
  const { list, rows, filters, searched } = input.body;
  const row = await listTables(tx)
    .insertInto('app.list_download')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      list,
      row_count: rows,
      filters: [...filters],
      searched,
      created_by: context.membership.id,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  await context.audit.record({
    action: 'platform.list.downloaded',
    entityId: row.id,
    changes: {
      'app.list_download.list': { after: list },
      'app.list_download.row_count': { after: rows },
      'app.list_download.filters': { after: [...filters] },
      'app.list_download.searched': { after: searched },
    },
  });
  return { id: row.id };
};

export const listRoutes = [route(recordListDownload, recordListDownloadHandler)];
