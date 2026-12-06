// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engage module's published contracts (ADR 0016): mailings, who they
// can go to, what became of each delivery, and audit action codes, safe for
// the browser.

import '@pixel-scientists/domain/jitless';

export { engageAuditActions, type EngageAuditAction } from './audit.ts';
export {
  MAX_BODY,
  audienceEstimateSchema,
  audienceKinds,
  audienceOptionsSchema,
  audienceSchema,
  deliveryCountsSchema,
  deliveryOutcomeSchema,
  deliveryPageSchema,
  deliveryQuerySchema,
  deliverySchema,
  deliveryStates,
  mailingInputSchema,
  mailingListSchema,
  mailingSchema,
  mailingStates,
  mailingSummarySchema,
  outcomeCodeSchema,
  type Audience,
  type AudienceEstimate,
  type AudienceKind,
  type AudienceOptions,
  type Delivery,
  type DeliveryCounts,
  type DeliveryOutcome,
  type DeliveryPage,
  type DeliveryState,
  type Mailing,
  type MailingInput,
  type MailingList,
  type MailingState,
  type MailingSummary,
} from './mailings.ts';
export { MAX_RECIPIENTS, engageMessages, engageRefusals, type EngageMessage } from './messages.ts';
export {
  cancelMailing,
  createMailing,
  engageRoutes,
  estimateAudience,
  getMailing,
  listAudienceOptions,
  listDeliveries,
  listMailings,
  removeMailing,
  sendMailing,
  updateMailing,
} from './routes.ts';
