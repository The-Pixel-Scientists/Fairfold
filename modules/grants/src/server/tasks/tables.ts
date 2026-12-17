// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables grants' tasks reach (migration 0305), as the API's role may.

import type { TaskAssignee, TaskTrigger } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type TaskTables = {
  'grants.application_task': {
    tenant_id: string;
    id: Generated<string>;
    task_id: string;
    application_id: string;
  };
  'grants.task_template': {
    tenant_id: string;
    id: Generated<string>;
    round_id: string;
    trigger: TaskTrigger;
    stage_id: string | null;
    title: string;
    detail: string;
    due_days: number;
    assign_to: TaskAssignee;
    assignee_id: string | null;
    position: number;
    created_by: string;
    updated_by: string;
  };
  'grants.application_owner': { application_id: string; membership_id: string };
  'grants.application': {
    id: string;
    round_id: string;
    organisation_id: string;
    status: string;
  };
  'grants.stage': { id: string; round_id: string; name: string; position: number };
  'grants.round': { id: string };
  'party.organisation': { id: string; name: string };
};

export const tasksDb = (tx: Tx) => tx.$extendTables<TaskTables>();
