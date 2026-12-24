// SPDX-License-Identifier: AGPL-3.0-or-later

export { createClient, type Client, type ClientOptions } from './client.ts';
export {
  ApiError,
  ConnectionError,
  WebhookError,
  type Problem,
  type WebhookFault,
} from './errors.ts';
export type { Routes, WebhookEvents } from './generated/api.ts';
export type { Answer, CallOptions, Input, Method, PagedPath, PathFor } from './routes.ts';
export {
  readWebhook,
  type WebhookEvent,
  type WebhookEventName,
  type WebhookRequest,
} from './webhooks.ts';
