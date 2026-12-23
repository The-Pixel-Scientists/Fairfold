// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The routes of one place large files are sent to (ADR 0065). The module
// begins an upload, as it decides who may attach what; everything after that
// is the same everywhere, and reaches only the caller's own upload at the
// place its address names. The module's own route then attaches the file.

import type { largeUploadRoutes, UploadPlan } from '@pixel-scientists/domain/files';

import type { TenantTransaction } from '../../database.ts';
import type { MemberContext } from '../../context.ts';
import { route, type Route } from '../../routes/register.ts';
import { notFound } from './withhold.ts';

type Params = Readonly<Record<string, string>>;

export interface UploadPlace<P extends Params> {
  /** The record and question in the address, as the upload was begun for. */
  readonly target: (params: P) => string;
  readonly begin: (args: {
    tx: TenantTransaction;
    context: MemberContext;
    input: { params: P; body: { name: string; bytes: number } };
  }) => Promise<UploadPlan>;
}

export function uploadRoutes<P extends Params>(
  contracts: ReturnType<typeof largeUploadRoutes>,
  place: UploadPlace<P>,
): readonly Route[] {
  // The contract has checked the params, under the names the place gave them.
  const at = (params: unknown) => {
    const { uploadId, partId, ...own } = params as Record<string, string>;
    const target = place.target(own as P);
    return { own: own as P, ref: { uploadId: uploadId ?? '', target }, partId: partId ?? '' };
  };
  return [
    route(
      contracts.beginUpload,
      ({ tx, context, input }) =>
        place.begin({ tx, context, input: { params: at(input.params).own, body: input.body } }),
      {
        replay: ({ context, input, id }) => {
          if (id === null) throw notFound('upload_not_found');
          return context.files.uploads.plan({ ...at(input.params).ref, uploadId: id });
        },
      },
    ),
    route(contracts.sendPart, ({ context, input }) => {
      const { ref, partId } = at(input.params);
      return context.files.uploads.sendPart({ ...ref, partId }, input.body.bytes);
    }),
    route(contracts.finishUpload, ({ context, input }) =>
      context.files.uploads.finish(at(input.params).ref),
    ),
    route(contracts.getUpload, ({ context, input }) =>
      context.files.uploads.status(at(input.params).ref),
    ),
    route(contracts.cancelUpload, async ({ context, input }) => {
      await context.files.uploads.cancel(at(input.params).ref);
      return undefined;
    }),
  ];
}
