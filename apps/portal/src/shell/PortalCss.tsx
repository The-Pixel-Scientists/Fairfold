// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own stylesheet for its portal (ADR 0046). It is on the pages
// listed here and no others: a stylesheet can hide or move words, so the
// pages where a person signs in, keeps an account safe, agrees to something
// or chooses how they are contacted never have it. A new page has to be added
// to the list to get it.

import { idSchema } from '@pixel-scientists/domain';
import { PORTAL_CSS_DRAFT_PARAMETER } from '@pixel-scientists/domain/platform/settings';
import {
  PUBLIC_FORM_PATH,
  RESPONSES_PATH,
  RESPONSE_PATH,
  SIGNED_IN_FORM_PATH,
} from '@pixel-scientists/forms/portal';
import {
  Button,
  MAIN_CONTENT_ID,
  Notice,
  matchPath,
  tenantAsset,
  useLocation,
} from '@pixel-scientists/ui';
import { useLayoutEffect, useState } from 'react';

import { useFunder } from '../funder.tsx';
import {
  ADD_ORGANISATION_PATH,
  APPLICATIONS_PATH,
  APPLICATION_PATH,
  BUDGET_PATH,
  CHANGES_PATH,
  CONVERSATION_PATH,
  COPY_ANSWERS_PATH,
  COUNTRIES_PATH,
  ELIGIBILITY_PATH,
  FIGURES_PATH,
  FUNDED_STORIES_PATH,
  FUNDED_STORY_PATH,
  GRANT_PATH,
  HOME_PATH,
  JOBS_PATH,
  JOB_APPLICATIONS_PATH,
  JOB_APPLICATION_PATH,
  JOB_PATH,
  MEMBERSHIP_PATH,
  MEMBER_DEVELOPMENT_PATH,
  MEMBER_DIRECTORY_PATH,
  MEMBER_EVENTS_PATH,
  MESSAGES_PATH,
  NEW_CONVERSATION_PATH,
  OPEN_GRANTS_PATH,
  OPEN_GRANT_PATH,
  ORGANISATIONS_PATH,
  ORGANISATION_PATH,
  OUTCOME_PATH,
  PEOPLE_PATH,
  PROGRAMMES_PATH,
  PROGRAMME_PATH,
  PUBLIC_DIRECTORY_PATH,
  QUESTIONS_PATH,
  REFEREES_PATH,
  REPORTS_PATH,
  REPORT_PATH,
  SECTION_PATH,
  SENT_PATH,
  SPEND_PATH,
  START_APPLICATION_PATH,
  SUBMITTED_PATH,
  VOLUNTEERING_PATH,
  VOLUNTEER_EXPENSES_PATH,
  VOLUNTEER_HOURS_PATH,
  VOLUNTEER_ROLES_PATH,
  VOLUNTEER_ROLE_PATH,
  VOLUNTEER_SHIFTS_PATH,
  WHAT_WE_FUND_PATH,
  WHICH_GRANT_PATH,
} from '../paths.ts';

export const styledPaths: readonly string[] = [
  HOME_PATH,
  OPEN_GRANTS_PATH,
  OPEN_GRANT_PATH,
  WHICH_GRANT_PATH,
  WHAT_WE_FUND_PATH,
  FUNDED_STORIES_PATH,
  FUNDED_STORY_PATH,
  PROGRAMMES_PATH,
  PROGRAMME_PATH,
  QUESTIONS_PATH,
  START_APPLICATION_PATH,
  APPLICATIONS_PATH,
  APPLICATION_PATH,
  ELIGIBILITY_PATH,
  SECTION_PATH,
  BUDGET_PATH,
  COUNTRIES_PATH,
  COPY_ANSWERS_PATH,
  REFEREES_PATH,
  SUBMITTED_PATH,
  OUTCOME_PATH,
  SENT_PATH,
  MESSAGES_PATH,
  NEW_CONVERSATION_PATH,
  CONVERSATION_PATH,
  REPORTS_PATH,
  REPORT_PATH,
  SPEND_PATH,
  FIGURES_PATH,
  GRANT_PATH,
  PEOPLE_PATH,
  CHANGES_PATH,
  ORGANISATIONS_PATH,
  ADD_ORGANISATION_PATH,
  ORGANISATION_PATH,
  VOLUNTEER_ROLES_PATH,
  VOLUNTEER_ROLE_PATH,
  VOLUNTEERING_PATH,
  VOLUNTEER_SHIFTS_PATH,
  VOLUNTEER_HOURS_PATH,
  VOLUNTEER_EXPENSES_PATH,
  PUBLIC_FORM_PATH,
  SIGNED_IN_FORM_PATH,
  RESPONSES_PATH,
  RESPONSE_PATH,
  JOBS_PATH,
  JOB_PATH,
  JOB_APPLICATIONS_PATH,
  JOB_APPLICATION_PATH,
  MEMBERSHIP_PATH,
  PUBLIC_DIRECTORY_PATH,
  MEMBER_EVENTS_PATH,
  MEMBER_DEVELOPMENT_PATH,
  MEMBER_DIRECTORY_PATH,
];

/** Whether the funder's own stylesheet may be on this page, from its path inside the funder's address. */
export const isStyledPath = (pathname: string): boolean =>
  styledPaths.some((pattern) => matchPath(pattern, pathname) !== null);

const DRAFT_KEY = 'tps.draft-look';

interface DraftLook {
  slug: string;
  id: string;
}

function readDraft(slug: string): string | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) ?? 'null') as DraftLook | null;
    return kept?.slug === slug && idSchema.safeParse(kept.id).success ? kept.id : null;
  } catch {
    // Storage is off, or holds something else: there is no preview.
    return null;
  }
}

/** Kept for the tab alone, so the preview follows from page to page and ends with the tab. */
function keepDraft(draft: DraftLook | null): void {
  try {
    if (draft === null) window.sessionStorage.removeItem(DRAFT_KEY);
    else window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage is off: the preview lasts for the page it was opened on.
  }
}

const sheet = () => document.head.querySelector<HTMLLinkElement>('link[data-portal-css]');

/**
 * Puts the stylesheet on the page, or takes it out of use, before the browser
 * draws. The answer is whether the server had nothing at that address.
 */
function useSheet(href: string | null): boolean {
  const [missing, setMissing] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (href === null) return;
    let link = sheet();
    if (link === null || link.getAttribute('href') !== href) {
      link?.remove();
      link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.dataset['portalCss'] = '';
      link.addEventListener('error', () => {
        setMissing(href);
      });
      document.head.append(link);
    } else if (link.sheet !== null) {
      link.sheet.disabled = false;
    }
    return () => {
      const shown = sheet();
      // One still on its way would come into use as it arrived, so it goes instead.
      if (shown?.sheet) shown.sheet.disabled = true;
      else shown?.remove();
    };
  }, [href]);
  return href !== null && missing === href;
}

/**
 * Applies the funder's own stylesheet to the page it is on, when the funder
 * has one and the page may have it. A preview link shows a draft instead, and
 * a notice says so on every page, the ones that never have a stylesheet too.
 */
export function PortalCss() {
  const funder = useFunder();
  const { pathname, search } = useLocation();
  const slug = funder?.status === 'ready' ? funder.slug : null;
  const asked = idSchema.safeParse(new URLSearchParams(search).get(PORTAL_CSS_DRAFT_PARAMETER));
  const linked = asked.success ? asked.data : null;
  const [stopped, setStopped] = useState(false);
  const draft = slug === null || stopped ? null : (linked ?? readDraft(slug));

  useLayoutEffect(() => {
    if (slug !== null && linked !== null) keepDraft({ slug, id: linked });
  }, [slug, linked]);

  const styled = isStyledPath(pathname);
  const live = funder?.status === 'ready' && funder.portalCss;
  const missing = useSheet(
    slug === null || !styled || (draft === null && !live)
      ? null
      : draft === null
        ? tenantAsset(slug, 'portal.css')
        : `/api/public/tenants/${encodeURIComponent(slug)}/portal-css-drafts/${draft}`,
  );

  if (draft === null) return null;
  let words = 'Only people with the preview link see it, and only in this tab.';
  if (!styled) words = 'This page never uses your own stylesheet, so it keeps the standard look.';
  if (missing) words = 'It has been published, replaced or removed. Ask for a new preview link.';
  return (
    <div className="mx-auto w-full max-w-2xl">
      <Notice
        tone="info"
        title={missing ? 'This draft look is no longer there' : 'You are looking at a draft look'}
        action={
          <Button
            onClick={() => {
              keepDraft(null);
              setStopped(true);
              // The button goes, so the keyboard carries on from the page.
              document.getElementById(MAIN_CONTENT_ID)?.focus();
            }}
          >
            Stop looking at it
          </Button>
        }
      >
        {words}
      </Notice>
    </div>
  );
}
