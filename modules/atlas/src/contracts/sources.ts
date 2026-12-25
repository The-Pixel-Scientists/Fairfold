// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One source of open grants data as an operator names it in
// TPS_OPEN_GRANTS_SOURCES (ADR 0086). The server reads it once at start-up.

import { z } from 'zod';

const words = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value));

const address = z
  .string()
  .max(500)
  .refine((value) => {
    const url = URL.parse(value);
    return url?.protocol === 'https:' && url.username === '' && url.password === '';
  });

export const sourceSettingSchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  title: words(200),
  url: address,
  format: z.enum(['json', 'csv', 'xlsx']),
  licence: words(200),
  licenceUrl: z
    .string()
    .max(500)
    .regex(/^https?:\/\/\S+$/),
  credit: words(500),
  /** The first award date to keep. */
  since: z.iso.date().optional(),
});
export type SourceSetting = z.infer<typeof sourceSettingSchema>;
