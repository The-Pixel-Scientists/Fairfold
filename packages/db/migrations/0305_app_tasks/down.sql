-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0305, down: drops tasks, their links and the rounds' task templates.

DROP TABLE grants.task_template;
DROP TABLE governance.meeting_task;
DROP TABLE finance.payment_task;
DROP TABLE crm.organisation_task;
DROP TABLE grants.application_task;
DROP TABLE app.task;
DROP FUNCTION app.set_task_done();
