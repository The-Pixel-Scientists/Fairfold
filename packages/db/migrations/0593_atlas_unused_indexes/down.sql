-- SPDX-License-Identifier: AGPL-3.0-or-later

-- As migration 0439 made them.
CREATE INDEX open_funder_name ON atlas.open_funder USING gin (lower(name) ext.gin_trgm_ops);
CREATE INDEX open_grant_words ON atlas.open_grant USING gin (words);
CREATE INDEX open_grant_recipient ON atlas.open_grant USING gin (lower(recipient_name) ext.gin_trgm_ops);
