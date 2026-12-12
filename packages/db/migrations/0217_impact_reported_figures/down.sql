-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0217, down: drops grantees' reported figures and their evidence.

DROP TABLE impact.reported_figure_evidence;
DROP FUNCTION impact.check_figure_evidence();
DROP TABLE impact.reported_figure;
DROP FUNCTION impact.keep_accepted_figure();
