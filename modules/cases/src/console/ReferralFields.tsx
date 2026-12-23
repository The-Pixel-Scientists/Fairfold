// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The boxes about a referral itself: who sent it, why, and how soon it
// needs an answer. On a new case and when the details change.

import type { CaseLists } from '../contracts/index.ts';
import { useSeesCrm } from './ClientFields.tsx';
import { findOrganisations, Finder } from './Finder.tsx';
import type { Found } from './Finder.tsx';
import { LongBox, SelectBox, TextBox } from './Page.tsx';
import { offered } from './words.ts';

export interface ReferralDraft {
  priority: string;
  source: string;
  reason: string;
  referrer: string;
  referrerContact: string;
  organisation: Found | null;
}

export const referralFields = [
  'priority',
  'source',
  'reason',
  'referrer',
  'referrerContact',
  'referrerOrganisationId',
] as const;

export const referralBody = ({ organisation, ...rest }: ReferralDraft, seesCrm: boolean) => ({
  ...rest,
  ...(seesCrm ? { referrerOrganisationId: organisation?.id ?? null } : {}),
});

export function ReferralFields({
  draft,
  first,
  lists,
  onChange,
  errorFor,
}: {
  draft: ReferralDraft;
  /** What it held when the form opened: an item put away since is still offered here. */
  first: ReferralDraft;
  lists: CaseLists;
  onChange: (draft: ReferralDraft) => void;
  errorFor: (field: string) => string | undefined;
}) {
  const seesCrm = useSeesCrm();
  const box = (id: Exclude<keyof ReferralDraft, 'organisation'>) => ({
    id,
    value: draft[id],
    error: errorFor(id),
    onChange: (value: string) => {
      onChange({ ...draft, [id]: value });
    },
  });
  const options = (list: 'priorities' | 'sources', chosen: string) =>
    offered(lists, list, chosen).map(({ code, label }) => ({ value: code, label }));
  return (
    <>
      <LongBox
        {...box('reason')}
        label="Why they were referred"
        hint="What is going on, and what they or the referrer would like. Say what you were told and who told you."
        rows={6}
      />
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <SelectBox
          {...box('priority')}
          label="Priority"
          none="Choose one"
          options={options('priorities', first.priority)}
        />
        <SelectBox
          {...box('source')}
          label="Where the referral came from"
          none="Choose one"
          options={options('sources', first.source)}
        />
        <TextBox {...box('referrer')} label="Who referred them" optional />
        <TextBox {...box('referrerContact')} label="How to reach the referrer" optional />
      </div>
      {seesCrm && (
        <Finder
          id="referrerOrganisationId"
          label="Partner organisation"
          hint="Search by name, if they work for an organisation you know. Leave it empty if not."
          find={findOrganisations}
          chosen={draft.organisation}
          onChange={(organisation) => {
            onChange({ ...draft, organisation });
          }}
          error={errorFor('referrerOrganisationId')}
        />
      )}
    </>
  );
}
