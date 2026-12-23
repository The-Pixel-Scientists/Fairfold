// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from 'react';

import { productName } from '../product.ts';
import { loadRelease } from './release.ts';

/** "Fairfold v1.1.0" in the footer, so staff asking for help can say which version they have (#420). */
export function Version() {
  const [release, setRelease] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void loadRelease().then((found) => {
      if (live) setRelease(found);
    });
    return () => {
      live = false;
    };
  }, []);
  return release === null ? null : (
    <p>
      {productName} {release}
    </p>
  );
}
