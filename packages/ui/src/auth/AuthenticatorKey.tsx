// SPDX-License-Identifier: AGPL-3.0-or-later

import { encode } from 'uqr';

export interface AuthenticatorKeyProps {
  /** The key to type into an authenticator app. */
  secret: string;
  /** The `otpauth://` address that carries the key, for the QR code and the link. */
  uri: string;
}

/** Only an authenticator address becomes a link or a QR code, whatever the API sent. */
const AUTHENTICATOR_URI = /^otpauth:\/\/totp\/[^\s]+$/;

/**
 * The address as a QR code: dark squares on white, whatever the colour
 * scheme, with the four-module quiet zone scanners need. It is drawn in the
 * browser from the address alone; nothing is fetched.
 */
function QrCode({ uri }: { uri: string }) {
  const { data, size } = encode(uri, { ecc: 'M', border: 4 });
  const path = data
    .flatMap((row, y) =>
      row.flatMap((dark, x) => (dark ? [`M${String(x)} ${String(y)}h1v1h-1z`] : [])),
    )
    .join('');
  return (
    <svg
      role="img"
      aria-label="QR code of the set-up key, to scan with your authenticator app"
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      width="192"
      height="192"
      shapeRendering="crispEdges"
      className="h-48 w-48 max-w-full"
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}

/**
 * The set-up key for an authenticator app: a QR code to scan from another
 * device, the key as text to type, and a link that opens the app on this
 * device. The encoder is imported here and nowhere else.
 */
export function AuthenticatorKey({ secret, uri }: AuthenticatorKeyProps) {
  const grouped = secret.replace(/(.{4})(?=.)/g, '$1 ');
  const valid = AUTHENTICATOR_URI.test(uri);

  return (
    <div className="flex flex-col gap-2 rounded-md border border-divider bg-sunken p-3">
      {valid && (
        <>
          <p className="text-body text-ink">
            Scan this with your authenticator app, or type the key below.
          </p>
          <QrCode uri={uri} />
        </>
      )}
      <p className="text-body font-medium text-ink">Set-up key</p>
      <p className="font-mono text-lg break-all text-ink select-all">{grouped}</p>
      {valid && (
        <p className="text-body">
          <a href={uri}>Open in your authenticator app</a> if it is on this device.
        </p>
      )}
    </div>
  );
}
