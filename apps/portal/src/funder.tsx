// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's public name and look, read before anyone signs in (ADR 0019),
// so every page of the funder's portal shows them.

import { ProblemError } from '@pixel-scientists/domain/api';
import { DEFAULT_FORMATS, setFormats, type FormatCountry } from '@pixel-scientists/domain/platform';
import { getPublicTenant } from '@pixel-scientists/domain/platform/settings';
import type { PublicTenant } from '@pixel-scientists/domain/platform/settings';
import { TenantTheme, markDemoTab, useDemoTab } from '@pixel-scientists/ui';
import { Fragment, createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { callApi } from './api.ts';
import { useTenantSlug } from './tenant.ts';

export type Funder =
  | { status: 'loading' }
  /** The API does not know this funder: the link is wrong. */
  | { status: 'missing' }
  /** The funder could not be read. The portal still works, in the standard look and without the name. */
  | { status: 'unavailable' }
  | {
      status: 'ready';
      slug: string;
      name: string;
      hasLogo: boolean;
      preset: string;
      formats: FormatCountry | null;
      /** Whether the funder has a stylesheet of its own for the portal (ADR 0046). */
      portalCss: boolean;
      open: PublicTenant['open'];
    };

const FunderContext = createContext<Funder | null>(null);

/** Reads the funder's name and look, and applies the look to the page. */
export function FunderProvider({ children }: { children: ReactNode }) {
  const slug = useTenantSlug();
  const [funder, setFunder] = useState<Funder>({ status: 'loading' });
  const demo = useDemoTab();

  useEffect(() => {
    let current = true;
    callApi(getPublicTenant, { params: { slug } }, { anonymous: true }).then(
      (tenant) => {
        if (!current) return;
        const { name, theme, formats = null, portalCss = false, open, demo = false } = tenant;
        if (demo) markDemoTab();
        setFunder({
          status: 'ready',
          slug,
          name,
          hasLogo: theme.hasLogo,
          preset: theme.preset,
          formats,
          portalCss,
          open,
        });
      },
      (error: unknown) => {
        if (current) {
          setFunder({
            status:
              error instanceof ProblemError && error.status === 404 ? 'missing' : 'unavailable',
          });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [slug]);

  const formats = funder.status === 'ready' ? funder.formats : null;
  // Set before the pages below are drawn, and they are drawn afresh when it changes (ADR 0064).
  setFormats({ funder: formats });

  return (
    <FunderContext.Provider value={funder}>
      {/* React moves it to the head: a demo's made-up funder has no place in search results. */}
      {demo && <meta name="robots" content="noindex" />}
      {funder.status === 'ready' && <TenantTheme slug={slug} preset={funder.preset} />}
      <Fragment key={formats ?? DEFAULT_FORMATS}>{children}</Fragment>
    </FunderContext.Provider>
  );
}

/** The funder in the address; null on the pages outside any funder's address. */
export function useFunder(): Funder | null {
  return useContext(FunderContext);
}

/** The funder's name, or null while it is not known. */
export function useFunderName(): string | null {
  const funder = useFunder();
  return funder?.status === 'ready' ? funder.name : null;
}
