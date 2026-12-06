-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0151, up: a funder's own word for what an indicator counts,
-- such as sessions, devices or trees, shown beside its figures. The unit
-- still says how a figure behaves (whole or not, how it is combined); the
-- label is only words, so it may change at any time, even once the
-- indicator has targets and results. Only a count or another number takes
-- one: people, percentages, money and hours already say what they are.
-- Empty means no label. Text is as line() leaves it, with the same pattern
-- as the indicator's name (migration 0067).
--
-- app_api, which already writes indicators, may set the column; no other
-- role gains a right.

ALTER TABLE impact.indicator
  ADD COLUMN unit_label text NOT NULL DEFAULT ''
    CHECK (char_length(unit_label) BETWEEN 0 AND 40)
    CONSTRAINT indicator_unit_label_text CHECK (unit_label !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  ADD CONSTRAINT indicator_unit_label_unit
    CHECK (unit_label = '' OR unit IN ('count', 'number'));

GRANT INSERT (unit_label), UPDATE (unit_label) ON impact.indicator TO app_api;
