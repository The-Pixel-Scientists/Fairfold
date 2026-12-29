// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PaymentService } from '../../contracts/index.ts';
import { gocardlessClient } from './gocardless.ts';
import { paypalClient } from './paypal.ts';
import type { ServiceClient, ServiceKey, ServiceOptions } from './service.ts';
import { stripeClient } from './stripe.ts';

const clients: Readonly<Record<PaymentService, (options: ServiceOptions) => ServiceClient>> = {
  stripe: stripeClient,
  paypal: paypalClient,
  gocardless: gocardlessClient,
};

/** Opens a payment service with its key. Every request goes out through `send`. */
export const openService =
  (send: typeof fetch) =>
  (kind: PaymentService, key: ServiceKey): ServiceClient =>
    clients[kind]({ key, fetch: send });
