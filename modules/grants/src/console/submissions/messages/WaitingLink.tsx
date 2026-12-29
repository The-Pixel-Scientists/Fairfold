// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, buttonClassName, useLoad } from '@pixel-scientists/ui';

import { MESSAGES_WAITING_PATH } from '../paths.ts';
import { loadWaiting } from './loaders.ts';

const loadAll = () => loadWaiting({});

/**
 * The way to the messages waiting, with how many conversations have some, for the header of the
 * submissions list and the grants register. It shows nothing while nothing waits.
 */
export function WaitingLink() {
  const { state } = useLoad(loadAll);
  if (state.status !== 'ready' || state.value.counts.all === 0) return null;
  return (
    <Link to={MESSAGES_WAITING_PATH} className={buttonClassName()}>
      Messages waiting ({String(state.value.counts.all)})
    </Link>
  );
}
