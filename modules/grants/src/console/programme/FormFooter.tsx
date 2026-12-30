// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, SaidNotice } from '@pixel-scientists/ui';

import { LinkButton } from './Page.tsx';

/**
 * The end of a form: what has happened, as the success notice, then the
 * button that saves and a link back. The notice's region is on the page from
 * the start, so a screen reader announces the words when they appear.
 */
export function FormFooter({
  save,
  pending,
  back,
  backTo,
  saved,
}: {
  save: string;
  pending: boolean;
  back: string;
  backTo: string;
  /** Said after a save, such as "Programme saved." Pass false or nothing before. */
  saved: string | false;
}) {
  return (
    <>
      <SaidNotice>{saved === false ? '' : saved}</SaidNotice>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          {save}
        </Button>
        <LinkButton to={backTo}>{back}</LinkButton>
      </div>
    </>
  );
}
