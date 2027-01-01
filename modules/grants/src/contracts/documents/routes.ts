// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Linked documents and historic files (#213, migration 0289).
//
// A programme, an application or grant, or an organisation carries links to
// documents kept in another store, each with a label. A funder may list the
// hosts its links must be on; with none listed, any https address is taken.
//
// Historic files load in bulk from a manifest: one row per file naming the
// file and the record it belongs to. Rows go up in pages, so a manifest of
// any length loads, and are matched as they arrive. Each file is uploaded on
// its own, scanned and stored, so an import stops and carries on at will: a
// row waits until its file is stored. A row sent again changes nothing.
//
// Staff who can read submissions see documents; `grants.documents.manage`
// adds and removes links, sets the hosts and runs imports.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute, rawUploadContentType } from '@pixel-scientists/domain/api';
import { fileTypes, largeUploadRoutes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { z } from 'zod';

/** The most hosts a funder lists. */
export const MAX_DOCUMENT_HOSTS = 100;

/** The most manifest rows one request carries. */
export const MANIFEST_PAGE = 1000;

/** The most waiting rows one read gives. */
export const WAITING_PAGE = 500;

export const documentMessages = {
  hostNotAllowed: (hosts: readonly string[]) =>
    `Link to a document on ${hosts.join(', ')}. Your organisation takes links on those hosts only.`,
  notHttps: 'Enter an address that starts with https://.',
  unknownRecord: 'We could not find that record. Reload the page and try again.',
  notWaiting: 'That file is already stored, or its row matched no record.',
  wrongName: 'Upload the file the manifest names for this row.',
} as const;

/** A host name in lower case, such as contoso.sharepoint.com. */
export const documentHostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, {
    error: 'Enter a host name, such as contoso.sharepoint.com.',
  });

/** True when `host` is `allowed` or one of its subdomains. */
export const onHost = (host: string, allowed: string) =>
  host === allowed || host.endsWith(`.${allowed}`);

/** The host of an https address with no user name or password, or null. */
export function httpsHost(url: string): string | null {
  if (!url.startsWith('https://') || !URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') return null;
  return documentHostSchema.safeParse(parsed.hostname).data ?? null;
}

const member = z.object({ membershipId: idSchema, name: z.string().nullable() });

export const documentLinkSchema = z.object({
  id: idSchema,
  url: z.string(),
  host: z.string(),
  label: z.string(),
  addedBy: member,
  addedAt: z.iso.datetime(),
});

export type DocumentLink = z.infer<typeof documentLinkSchema>;

export const historicDocumentSchema = z.object({
  id: idSchema,
  fileName: z.string(),
  label: z.string().nullable(),
  documentOn: z.iso.date().nullable(),
  sizeBytes: z.int().nullable(),
  storedAt: z.iso.datetime(),
  importTitle: z.string(),
});

export type HistoricDocument = z.infer<typeof historicDocumentSchema>;

export const documentListSchema = z.object({
  links: z.array(documentLinkSchema),
  files: z.array(historicDocumentSchema),
  /** The hosts links must be on; empty when any https address is taken. */
  hosts: z.array(z.string()),
});

export type DocumentList = z.infer<typeof documentListSchema>;

/** Exactly one record: a programme, an application or grant, or an organisation. */
export const documentRecordSchema = z
  .strictObject({
    programme: idSchema.optional(),
    submission: idSchema.optional(),
    organisation: idSchema.optional(),
  })
  .refine(
    (query) =>
      [query.programme, query.submission, query.organisation].filter((value) => value !== undefined)
        .length === 1,
    { error: 'Give one programme, submission or organisation.' },
  );

export type DocumentRecord = z.input<typeof documentRecordSchema>;

export const documentLinkInputSchema = z.strictObject({
  record: documentRecordSchema,
  url: z.string().trim().min(1).max(2000),
  label: z
    .string()
    .trim()
    .min(1, { error: 'Enter a label, such as Signed grant agreement.' })
    .max(200)
    .regex(/^[^\n\r\t]*$/),
});

export type DocumentLinkInput = z.input<typeof documentLinkInputSchema>;

export const documentHostsSchema = z.strictObject({
  hosts: z.array(documentHostSchema).max(MAX_DOCUMENT_HOSTS),
});

export type DocumentHosts = z.infer<typeof documentHostsSchema>;

export const savedDocumentHostsSchema = documentHostsSchema.extend({
  /** When the list last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type SavedDocumentHosts = z.infer<typeof savedDocumentHostsSchema>;

export const historicMatches = ['application', 'organisation'] as const;
export type HistoricMatch = (typeof historicMatches)[number];

export const historicStates = ['unmatched', 'waiting', 'stored', 'refused'] as const;
export type HistoricState = (typeof historicStates)[number];

export const historicImportSchema = z.object({
  id: idSchema,
  title: z.string(),
  matchOn: z.enum(historicMatches),
  createdAt: z.iso.datetime(),
  createdBy: member,
  rows: z.int().min(0),
  counts: z.object({
    unmatched: z.int().min(0),
    waiting: z.int().min(0),
    stored: z.int().min(0),
    refused: z.int().min(0),
  }),
});

export type HistoricImport = z.infer<typeof historicImportSchema>;

/** The most historic file imports one list holds, newest first. */
export const MAX_LISTED_HISTORIC_IMPORTS = 500;

export const historicImportsSchema = z.object({
  imports: z.array(historicImportSchema),
  /** True when there are more imports than the list holds, so the page can say so. */
  truncated: z.boolean().optional(),
});

export const historicImportInputSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\n\r\t]*$/),
  matchOn: z.enum(historicMatches),
});

export const manifestRowSchema = z.strictObject({
  row: z.int().min(1).max(10_000_000),
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[^\n\r\t/\\]+$/),
  reference: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\n\r\t]+$/),
  label: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\n\r\t]+$/)
    .nullable(),
  documentOn: z.iso.date().nullable(),
});

export type ManifestRow = z.infer<typeof manifestRowSchema>;

export const manifestPageSchema = z.strictObject({
  rows: z.array(manifestRowSchema).min(1).max(MANIFEST_PAGE),
});

export const historicRowSchema = z.object({
  id: idSchema,
  row: z.int(),
  fileName: z.string(),
  reference: z.string(),
  state: z.enum(historicStates),
  refusal: z.string().nullable(),
  /** The record the row matched, by name, with where it opens. */
  record: z.object({ kind: z.enum(historicMatches), id: idSchema, name: z.string() }).nullable(),
});

export type HistoricRow = z.infer<typeof historicRowSchema>;

export const historicRowsQuerySchema = z.strictObject({
  state: z.enum(historicStates).optional(),
  /** Rows after this row number, for the next page. */
  after: z.coerce.number().int().min(0).optional(),
});

export const historicRowsSchema = z.object({
  import: historicImportSchema,
  rows: z.array(historicRowSchema),
  /** The row number to read on from, or null on the last page. */
  next: z.int().nullable(),
});

export type HistoricRows = z.infer<typeof historicRowsSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const manage = { ...read, permission: 'grants.documents.manage' } as const;

const importParams = z.strictObject({ importId: idSchema });

export const listDocuments = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/documents',
  summary:
    'List the linked documents and historic files of a programme, application or organisation',
  query: documentRecordSchema,
  responses: { 200: documentListSchema },
});

export const addDocumentLink = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/documents/links',
  summary: 'Link a document kept in another store to a programme, application or organisation',
  body: documentLinkInputSchema,
  responses: { 200: documentListSchema },
});

export const removeDocumentLink = defineRoute({
  ...manage,
  method: 'DELETE',
  path: '/console/documents/links/:linkId',
  summary: 'Remove a link to a document',
  params: z.strictObject({ linkId: idSchema }),
  responses: { 204: null },
});

export const downloadHistoricFile = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/documents/files/:documentId',
  summary: 'Download a historic file, recording the read',
  params: z.strictObject({ documentId: idSchema }),
  responses: { 200: { raw: fileTypes } },
});

export const getDocumentHosts = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/document-hosts',
  summary: 'List the hosts document links must be on',
  responses: { 200: savedDocumentHostsSchema },
});

export const setDocumentHosts = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/document-hosts',
  summary: 'Set the hosts document links must be on; none takes any https address',
  body: documentHostsSchema,
  responses: { 200: savedDocumentHostsSchema },
});

export const listHistoricImports = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/historic-imports',
  summary: 'List imports of historic files, with how far each has got',
  responses: { 200: historicImportsSchema },
});

export const startHistoricImport = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/historic-imports',
  summary: 'Start an import of historic files',
  body: historicImportInputSchema,
  responses: { 201: historicImportSchema },
});

export const addManifestRows = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/historic-imports/:importId/rows',
  summary: "Add a page of an import's manifest; each row is matched to its record",
  params: importParams,
  body: manifestPageSchema,
  responses: { 200: historicImportSchema },
});

export const listHistoricRows = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/historic-imports/:importId/rows',
  summary: "Read a page of an import's rows, by state",
  params: importParams,
  query: historicRowsQuerySchema,
  responses: { 200: historicRowsSchema },
});

export const uploadHistoricFile = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/historic-files/:documentId',
  summary: 'Upload the file a waiting manifest row names, scanned before it is stored',
  params: z.strictObject({ documentId: idSchema }),
  body: { raw: [rawUploadContentType], maxBytes: MAX_FILE_BYTES },
  responses: { 200: historicRowSchema },
});

const HISTORIC_UPLOADS = '/console/historic-files/:documentId/uploads';

/** The same for a file of more than 10 MiB, sent in parts (ADR 0065). */
export const historicFileUploads = largeUploadRoutes(manage, HISTORIC_UPLOADS, {
  documentId: idSchema,
});

export const storeHistoricUpload = defineRoute({
  ...manage,
  method: 'POST',
  path: `${HISTORIC_UPLOADS}/:uploadId/attach`,
  summary: 'Store a file sent in parts against the manifest row it was sent for, once scanned',
  params: z.strictObject({ documentId: idSchema, uploadId: idSchema }),
  responses: { 200: historicRowSchema },
});

export const documentRoutes = {
  listDocuments,
  addDocumentLink,
  removeDocumentLink,
  downloadHistoricFile,
  getDocumentHosts,
  setDocumentHosts,
  listHistoricImports,
  startHistoricImport,
  addManifestRows,
  listHistoricRows,
  uploadHistoricFile,
  storeHistoricUpload,
} as const;
