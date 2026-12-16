// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The platform's tasks (issue 179, ADR 0030), which grants links to its
// applications through grants.application_task. Each call runs in the
// request's transaction.

import type { MemberName } from '@pixel-scientists/domain/notes';
import type { Permission } from '@pixel-scientists/domain/platform';
import type { Task } from '@pixel-scientists/domain/tasks';

import type { Tx } from '../programme/tables.ts';

export interface GrantsTasks {
  /** The active members who hold `permission` and use tasks: whom a task may be given to. */
  assignable(tx: Tx, permission: Permission): Promise<MemberName[]>;
  /** Writes a task and answers its id; `createdBy` null for one a template made. */
  addTask(
    tx: Tx,
    task: {
      title: string;
      detail: string;
      assigneeId: string | null;
      dueOn: string | null;
      createdBy: string | null;
    },
  ): Promise<string>;
  /** These tasks, open first and soonest due first. */
  readTasks(tx: Tx, taskIds: readonly string[]): Promise<Task[]>;
}
