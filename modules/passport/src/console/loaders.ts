// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to.

import { call, upload } from '@pixel-scientists/domain/api';

import {
  getDocument,
  getProfile,
  getReceivedProfile,
  getRequest,
  getShare,
  listConnections,
  listDocumentKinds,
  listRequests,
  listRequestTemplates,
  listShares,
  uploadProfileFile,
} from '../contracts/index.ts';
import type { RequestStatus, ShareStatus } from '../contracts/index.ts';

export const loadProfile = () => call(getProfile, {});

export const loadKinds = () => call(listDocumentKinds, {});

/** The profile with the kinds of document it can hold, for the documents list. */
export async function loadDocuments() {
  const [profile, { kinds }] = await Promise.all([loadProfile(), loadKinds()]);
  return { profile, kinds };
}

/** A document with the kinds it could be. */
export async function loadDocument(documentId: string) {
  const [document, { kinds }] = await Promise.all([
    call(getDocument, { params: { documentId } }),
    loadKinds(),
  ]);
  return { document, kinds };
}

export async function loadShares(status: ShareStatus | null, cursor?: string) {
  const { shares, nextCursor } = await call(listShares, {
    query: {
      ...(status === null ? {} : { status }),
      ...(cursor === undefined ? {} : { cursor }),
    },
  });
  return { items: shares, nextCursor };
}

/** A share, with the documents that could answer it. */
export async function loadShare(shareId: string) {
  const [share, profile] = await Promise.all([
    call(getShare, { params: { shareId } }),
    loadProfile(),
  ]);
  return { share, documents: profile.documents.filter(({ archived }) => !archived) };
}

export const loadConnections = () => call(listConnections, {});

export async function loadRequests(status: RequestStatus | null, cursor?: string) {
  const { requests, nextCursor, counts } = await call(listRequests, {
    query: {
      ...(status === null ? {} : { status }),
      ...(cursor === undefined ? {} : { cursor }),
    },
  });
  return { items: requests, nextCursor, counts };
}

/** What was asked of one organisation, or for one application. */
export const loadRequestsAbout = (about: { organisation: string } | { application: string }) =>
  call(listRequests, { query: about });

export const loadRequest = (requestId: string) => call(getRequest, { params: { requestId } });

export const loadReceived = (receivedId: string) =>
  call(getReceivedProfile, { params: { receivedId } });

export const loadTemplates = () => call(listRequestTemplates, {});

/** Uploads a file for a document; saving the document links it. */
export const sendProfileFile = (file: File) => upload(uploadProfileFile, {}, file);
