// SPDX-License-Identifier: AGPL-3.0-or-later

import { encode } from 'uqr';

export interface QrCodeProps {
  /** What a scanner reads, such as an address. */
  value: string;
  /** What the code is for, in words, for people who cannot scan it. */
  label: string;
  /** Its size, such as `h-48 w-48`. */
  className: string;
}

/**
 * A QR code: dark squares on white, whatever the colour scheme, with the
 * four-module quiet zone scanners need. It is drawn in the browser from the
 * value alone; nothing is fetched. The encoder is imported here and nowhere
 * else.
 */
export function QrCode({ value, label, className }: QrCodeProps) {
  const { data, size } = encode(value, { ecc: 'M', border: 4 });
  const path = data
    .flatMap((row, y) =>
      row.flatMap((dark, x) => (dark ? [`M${String(x)} ${String(y)}h1v1h-1z`] : [])),
    )
    .join('');
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
