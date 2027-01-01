// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's composition (ADR 0016, ADR 0080): its routes and what it
// adds to the platform. The records that may go on a phone come from the
// tools that own them, each through the `fieldSources` of its own
// composition, read when a request runs since they are built side by side.
//
// Every handler runs in the request's transaction, so row-level security
// keeps each answer in the caller's tenant. A photo is scanned and stored
// by the file service before the send that links it.

import { createHash } from 'node:crypto';

import {
  modules,
  switchableModuleIds,
  type SwitchableModuleId,
} from '@pixel-scientists/domain/platform';
import { fileRefusalMessages, MAX_FILE_BYTES, type FileView } from '@pixel-scientists/domain/files';
import { fieldRoutes } from '@pixel-scientists/field/contracts';
import {
  fieldErasure,
  fieldHandlers,
  fieldRepoint,
  fieldSubjectData,
  fieldSubjectRules,
  fieldWarehouse,
} from '@pixel-scientists/field/server';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import type { MemberContext } from '../context.ts';
import type { TenantTransaction } from '../database.ts';
import { memberNames } from '../platform/members/names.ts';
import { route, type Route } from '../routes/register.ts';
import { settingsChange } from './last-changes.ts';
import type { ModuleFactory } from './types.ts';

/** A photo leaves the phone as one of these: the page saves its own as JPEG. */
const PHOTO_TYPES = ['image/jpeg', 'image/png'] as const;

type Tables = {
  'app.tenant': { id: string; timezone: string };
  'app.tenant_module': { module: string; enabled: boolean };
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    created_at: Date;
    created_by: string | null;
    scan_state: string;
    linked_at: Date | null;
    erased_at: Date | null;
  };
};

export const fieldComposition: ModuleFactory = ({
  platform,
  fieldSources,
  database,
  publicTenants,
}) => {
  const handlers = fieldHandlers<MemberContext>({
    notFound: platform.notFound,
    refuse: platform.refuse,
    sha256: (text) => createHash('sha256').update(text).digest('base64url'),
    sources: fieldSources,
    async toolsOn(tx) {
      const rows = await tx
        .$extendTables<Tables>()
        .selectFrom('app.tenant_module')
        .select('module')
        .where('enabled', '=', true)
        .execute();
      const on = new Set(rows.map(({ module }) => module));
      return new Set<SwitchableModuleId>(switchableModuleIds.filter((id) => on.has(id)));
    },
    timeZone: async (tx) => {
      const { timezone } = await tx
        .$extendTables<Tables>()
        .selectFrom('app.tenant')
        .select('timezone')
        .where((eb) => eb('id', '=', eb.fn<string>('app.current_tenant_id', [])))
        .executeTakeFirstOrThrow();
      return timezone;
    },
    toolName: (module) => modules[module].label,
    memberNames,
    // Locked, so none changes before the tool's own save links it.
    async filesReady(tx, fileIds, membershipId) {
      const ready = await tx
        .$extendTables<Tables>()
        .selectFrom('app.file')
        .select('id')
        .where('id', 'in', [...fileIds])
        .where('created_by', '=', membershipId)
        .where('scan_state', '=', 'clean')
        .where('linked_at', 'is', null)
        .where('erased_at', 'is', null)
        .forUpdate()
        .execute();
      return ready.length === new Set(fileIds).size;
    },
  });

  const routes: Route[] = [
    route(fieldRoutes.getFieldOverview, handlers.getFieldOverview),
    route(fieldRoutes.listWork, handlers.listWork),
    route(fieldRoutes.setUpPhone, handlers.setUpPhone, {
      replay: ({ tx, context, id }) =>
        handlers.replayPhone({ tx, context, id: platform.created(id) }),
    }),
    route(fieldRoutes.listMyPhones, handlers.listMyPhones),
    route(fieldRoutes.checkInPhone, handlers.checkInPhone),
    route(fieldRoutes.isPhoneStopped, async ({ input }) => {
      const { slug, deviceId } = input.params;
      const tenant = await publicTenants.tenant(slug);
      if (tenant === undefined) throw platform.notFound();
      // The phone's own id is its credential here, and the transaction looks up nothing but that.
      return database.inTenant(trustedTenantId(tenant.id), (tx) =>
        handlers.phoneStopped(tx, deviceId),
      );
    }),
    route(fieldRoutes.stopMyPhone, handlers.stopMyPhone),
    route(fieldRoutes.listPhones, handlers.listPhones),
    route(fieldRoutes.stopPhone, handlers.stopPhone),
    route(fieldRoutes.takeOut, handlers.takeOut, {
      replay: ({ tx, context, id }) =>
        handlers.replayPacket({ tx, context, id: platform.created(id) }),
    }),
    route(fieldRoutes.removePacket, handlers.removePacket),
    route(
      fieldRoutes.uploadPhoto,
      async ({ tx, context, input }) => {
        await handlers.mayUpload(tx, context, input.params.packetId);
        const stored = await context.files.store({
          name: input.body.name,
          bytes: input.body.bytes,
          allowedTypes: PHOTO_TYPES,
          maxBytes: MAX_FILE_BYTES,
        });
        if ('refusal' in stored) {
          // Answered after the commit, so the refused file's row and audit event are kept.
          const message = fileRefusalMessages[stored.refusal];
          context.afterCommit(() => Promise.reject(platform.refuse(400, message)));
          return undefined as never;
        }
        return stored.file;
      },
      {
        replay: async ({ tx, context, id }) => {
          const file = await uploadedPhoto(tx, platform.created(id), context.membership.id);
          if (file === null) throw platform.notFound();
          return file;
        },
      },
    ),
    route(fieldRoutes.sendBack, handlers.sendBack, {
      replay: ({ tx, context, id }) =>
        handlers.replaySubmission({ tx, context, id: platform.created(id) }),
    }),
    route(fieldRoutes.listSubmissions, handlers.listSubmissions),
    route(fieldRoutes.getSubmission, handlers.getSubmission),
    route(fieldRoutes.settleSubmission, handlers.settleSubmission),
    route(fieldRoutes.discardSubmission, handlers.discardSubmission),
    route(fieldRoutes.getFieldSettings, handlers.getFieldSettings),
    route(fieldRoutes.setFieldSettings, handlers.setFieldSettings, settingsChange('field.setting')),
  ];

  return {
    routes,
    erasure: [fieldErasure],
    warehouse: [fieldWarehouse],
    subjectData: [fieldSubjectData],
    repoints: [fieldRepoint],
    subjectRules: fieldSubjectRules,
  };
};

/** A photo the member uploaded, as the upload answered it, for a replay of the upload. */
async function uploadedPhoto(
  tx: TenantTransaction,
  fileId: string,
  membershipId: string,
): Promise<FileView | null> {
  const row = await tx
    .$extendTables<Tables>()
    .selectFrom('app.file')
    .select(['id', 'name', 'content_type', 'size_bytes', 'created_at'])
    .where('id', '=', fileId)
    .where('created_by', '=', membershipId)
    .where('scan_state', '=', 'clean')
    .where('erased_at', 'is', null)
    .executeTakeFirst();
  const type = PHOTO_TYPES.find((known) => known === row?.content_type);
  return row === undefined || type === undefined
    ? null
    : {
        id: row.id,
        name: row.name,
        type,
        bytes: Number(row.size_bytes),
        uploadedAt: row.created_at.toISOString(),
      };
}
