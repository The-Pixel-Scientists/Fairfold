// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The files on an application: sending one to a question, removing one, and
// where one downloads from. Every address here is made from ids. A file's
// name is shown as text and travels only in the upload's File-Name header: it
// is never put in an address, a page title or any other request.

import { apiBasePath, upload, uploadInParts } from '@pixel-scientists/domain/api';
import { MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  attachmentUploads,
  attachUpload,
  downloadAttachment,
  removeAttachment,
  uploadAttachment,
} from '@pixel-scientists/grants/contracts';
import type { AttachmentView } from '@pixel-scientists/grants/contracts';

import { callApi } from '../api.ts';
import { useOwnFiles } from '../own/files.ts';
import type { Files } from '../own/files.ts';

/** Where one of an application's files downloads from. */
export function downloadHref(applicationId: string, fileId: string): string {
  return `${apiBasePath}${downloadAttachment.path
    .replace(':applicationId', encodeURIComponent(applicationId))
    .replace(':fileId', encodeURIComponent(fileId))}`;
}

/** An application's files, from the list the page loaded. */
export const useFiles = (applicationId: string, initial: readonly AttachmentView[]): Files =>
  useOwnFiles(
    {
      send: async (fieldId, file, options) => {
        const params = { applicationId, fieldId };
        if (file.size <= MAX_FILE_BYTES) return upload(uploadAttachment, { params }, file, options);
        const uploadId = await uploadInParts(attachmentUploads, params, file, options);
        return callApi(attachUpload, { params: { ...params, uploadId } });
      },
      remove: (fileId) => callApi(removeAttachment, { params: { applicationId, fileId } }),
      hrefFor: (fileId) => downloadHref(applicationId, fileId),
    },
    initial,
  );
