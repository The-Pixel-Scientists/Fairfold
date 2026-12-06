// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Downloading a file a job made (ADR 0009, "Jobs that act for a user"). The
// file must be the output of a job request the caller made, ready and not yet
// expired, and the caller must still hold the permission the request was made
// under, so a member who has lost the right to an export loses its file too.
// Any other file, another member's or tenant's included, gets the same 404,
// which never says why. The file service sends only a clean job output and
// writes `platform.file.downloaded`.

import type { downloadJobFile } from '@pixel-scientists/domain/files';

import { ApiError } from '../../problems.ts';
import type { Handler } from '../../routes/register.ts';

type Tables = {
  'app.job_request': {
    requested_by: string;
    permission: string;
    status: string;
    output_file_id: string | null;
    expires_at: Date | null;
  };
};

const notFound = (): Error => new ApiError(404, undefined, { reason: 'file_not_found' });

export const downloadJobFileHandler: Handler<typeof downloadJobFile> = async ({
  tx,
  context,
  input,
}) => {
  const { fileId } = input.params;
  const request = await tx
    .$extendTables<Tables>()
    .selectFrom('app.job_request')
    .select(['permission', 'expires_at'])
    .where('output_file_id', '=', fileId)
    .where('requested_by', '=', context.membership.id)
    .where('status', '=', 'ready')
    .executeTakeFirst();
  if (request === undefined || request.expires_at === null) throw notFound();
  // Past its expiry a file is refused even before the expiry job removes it.
  if (request.expires_at.getTime() <= Date.now()) throw notFound();
  if (!(context.membership.permissions as ReadonlySet<string>).has(request.permission)) {
    throw notFound();
  }
  return context.files.sendOutput(fileId);
};
