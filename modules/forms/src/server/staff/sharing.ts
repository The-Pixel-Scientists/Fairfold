// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a form is answered: its page on the portal, and the frame for the
// funder's own website (ADR 0035).

import { signedInFormPath, type FormSharing } from '../../contracts/index.ts';
import type { Args, FormParams, StaffDependencies } from './context.ts';

const forAnyone = (respondents: string): boolean => respondents !== 'signed_in';

export function sharingHandlers<Tx>(deps: StaffDependencies<Tx>) {
  return {
    getFormSharing: async ({ tx, input }: Args<Tx, FormParams>): Promise<FormSharing> => {
      const { formId } = input.params;
      const store = deps.store(tx);
      const form = await store.find(formId);
      if (form === undefined) throw deps.notFound();
      const [latest] = await store.versions(formId);
      const { portalOrigin, embedOrigin } = deps.addresses;
      const { slug, websites } = await deps.funder(tx);
      // The database takes an anonymous answer only while both say it may.
      const anyone =
        latest !== undefined && forAnyone(latest.respondents) && forAnyone(form.respondents);
      const publicPath = `/${slug}/forms/${formId}`;
      return {
        published: latest !== undefined,
        anyone,
        link: `${portalOrigin}${anyone ? publicPath : `/${slug}${signedInFormPath(formId)}`}`,
        embed:
          embedOrigin === null
            ? null
            : {
                address: `${embedOrigin}${publicPath}`,
                script: `${embedOrigin}/embed.js`,
                websites: [...websites],
              },
      };
    },
  };
}
