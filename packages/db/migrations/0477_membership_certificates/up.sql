-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0477, up: a certificate of membership (ADR 0078). An
-- organisation chooses whether its members can download one, what it says
-- under their name, and who it is from. The certificate itself is made when
-- somebody asks for it, from the record as it stands, and never kept. Off
-- until someone turns it on, so nothing changes for an organisation that has
-- not said what its certificate should say.

ALTER TABLE membership.setting
  ADD COLUMN certificates boolean NOT NULL DEFAULT false,
  ADD COLUMN certificate_words text NOT NULL DEFAULT '' CHECK (char_length(certificate_words) <= 300)
    CONSTRAINT setting_certificate_words_text CHECK (certificate_words = '' OR certificate_words !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  ADD COLUMN certificate_signer text NOT NULL DEFAULT '' CHECK (char_length(certificate_signer) <= 120)
    CONSTRAINT setting_certificate_signer_text CHECK (certificate_signer = '' OR certificate_signer !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$');
GRANT INSERT (certificates, certificate_words, certificate_signer),
      UPDATE (certificates, certificate_words, certificate_signer)
  ON membership.setting TO app_api;
