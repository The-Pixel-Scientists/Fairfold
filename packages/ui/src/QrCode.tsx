// SPDX-License-Identifier: AGPL-3.0-or-later

import { encode } from 'uqr';

/** The four-module white border a scanner needs to find the code. */
const QUIET_ZONE = 4;

export interface QrSquares {
  /** Modules along each side, with the quiet zone. */
  size: number;
  /** Each dark module as `[x, y]`. */
  dark: readonly (readonly [number, number])[];
}

/** The squares of a QR code for some text. Drawn from the text alone; nothing is fetched. */
export function qrSquares(value: string): QrSquares {
  const { data, size } = encode(value, { ecc: 'M', border: QUIET_ZONE });
  return {
    size,
    dark: data.flatMap((row, y) => row.flatMap((on, x) => (on ? [[x, y] as const] : []))),
  };
}

const pathOf = ({ dark }: QrSquares) =>
  dark.map(([x, y]) => `M${String(x)} ${String(y)}h1v1h-1z`).join('');

/** The code as an SVG file, which stays sharp at any size on a poster. */
export function qrSvg(value: string): string {
  const squares = qrSquares(value);
  const { size } = squares;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(size)} ${String(size)}" ` +
    `width="1024" height="1024" shape-rendering="crispEdges">` +
    `<rect width="${String(size)}" height="${String(size)}" fill="#ffffff"/>` +
    `<path d="${pathOf(squares)}" fill="#000000"/></svg>`
  );
}

export interface QrCodeProps {
  value: string;
  /** What scanning it does, for someone who cannot see it. */
  label: string;
  /** Its size, such as `h-64 w-64`. */
  className?: string;
}

/** Text as a QR code: dark squares on white, whatever the colour scheme. */
export function QrCode({ value, label, className }: QrCodeProps) {
  const squares = qrSquares(value);
  const { size } = squares;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={pathOf(squares)} fill="#000000" />
    </svg>
  );
}
