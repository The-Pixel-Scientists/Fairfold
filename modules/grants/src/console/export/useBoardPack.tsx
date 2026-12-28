// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, Notice, useCan } from '@pixel-scientists/ui';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { MAX_BOARD_PACK_APPLICATIONS } from '../../contracts/index.ts';
import { startJob } from './jobs.ts';
import { useExport } from './useExport.tsx';

/**
 * Creating a board pack of the selection, for the selection toolbar: its
 * button, and how the pack is getting on, which stays when the selection is
 * cleared. Only the selected applications' ids are sent: the server chooses
 * the layout. Neither shows to someone who may not export.
 */
export function useBoardPack(selectedIds: readonly string[]): {
  action: ReactNode;
  progress: ReactNode;
} {
  const allowed = useCan('grants.applications.export');
  const { start, starting, panel } = useExport('pack');
  const [asked, setAsked] = useState(false);
  if (!allowed) return { action: null, progress: null };

  const over = Math.max(selectedIds.length - MAX_BOARD_PACK_APPLICATIONS, 0);

  function create() {
    setAsked(over > 0);
    if (over > 0) return;
    void start((key) => startJob.pack(selectedIds, key));
  }

  return {
    action: (
      <Button aria-disabled={starting || undefined} onClick={create}>
        Create board pack
      </Button>
    ),
    progress: (
      <>
        {asked && over > 0 && (
          <div role="alert">
            <Notice tone="warning" title="Too many applications for one board pack">
              A board pack holds up to {MAX_BOARD_PACK_APPLICATIONS}. Deselect {over} and try again.
              Your selection is kept.
            </Notice>
          </div>
        )}
        {panel}
      </>
    ),
  };
}
