// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Recruitment module's own warehouse tables (ADR 0016, ADR 0077): its
// jobs, the applications for them, each move, interviews and offers. So
// Reporting can say how many apply, where they heard, how far they get and
// how long a post takes to fill.
//
// An application goes without the person who made it. That someone applied
// for a job belongs on the tool's own page and nowhere wider, so no party id
// goes, and nothing here joins to `person`. Scores, comments, pay, answers
// and equality answers stay behind too. Only ids, codes, dates and the
// organisation's own words for its stages, sources and reasons go, each
// internal in the classification map.

import { column, nullable, type WarehouseTable } from './model.ts';

export const peopleTables = {
  vacancy: {
    module: 'people',
    rows: 'Every job, drafts and cancelled ones included, without its advert, its pay or why it was needed.',
    key: 'id',
    columns: {
      id: column('uuid', 'people.vacancy.id'),
      title: column('text', 'people.vacancy.title'),
      reference: column('text', 'people.vacancy.reference'),
      // draft, asked, approved, open, closed or cancelled.
      status: column('text', 'people.vacancy.status'),
      posts: column('integer', 'people.vacancy.posts'),
      // The organisation's own word for the contract, such as Fixed term.
      contract: nullable('text', 'people.list_item.name'),
      closes_at: nullable('timestamptz', 'people.vacancy.closes_at'),
      opened_at: nullable('timestamptz', 'people.vacancy.opened_at'),
      closed_at: nullable('timestamptz', 'people.vacancy.closed_at'),
      created_at: column('timestamptz', 'people.vacancy.created_at'),
    },
  },
  job_application: {
    module: 'people',
    rows: 'Every application for a job, with the stage it is at and no one named.',
    key: 'id',
    columns: {
      id: column('uuid', 'people.candidate.id'),
      vacancy_id: column('uuid', 'people.candidate.vacancy_id'),
      // portal or staff.
      source: column('text', 'people.candidate.source'),
      // Where they heard of the job, in the organisation's own words.
      heard: nullable('text', 'people.list_item.name'),
      stage: column('text', 'people.stage.name'),
      // sift, interview, offer, hired, unsuccessful or withdrawn.
      stage_kind: column('text', 'people.stage.kind'),
      applied_at: column('timestamptz', 'people.candidate.applied_at'),
      ended_at: nullable('timestamptz', 'people.candidate.ended_at'),
    },
  },
  job_application_move: {
    module: 'people',
    rows: 'Each time an application moved to a stage, with the reason chosen and not the note.',
    key: 'id',
    columns: {
      id: column('uuid', 'people.stage_move.id'),
      application_id: column('uuid', 'people.stage_move.candidate_id'),
      stage: column('text', 'people.stage.name'),
      stage_kind: column('text', 'people.stage.kind'),
      reason: nullable('text', 'people.list_item.name'),
      created_at: column('timestamptz', 'people.stage_move.created_at'),
    },
  },
  job_interview: {
    module: 'people',
    rows: 'Every interview time, those nobody took included, without its place.',
    key: 'id',
    columns: {
      id: column('uuid', 'people.slot.id'),
      vacancy_id: column('uuid', 'people.slot.vacancy_id'),
      application_id: nullable('uuid', 'people.slot.candidate_id'),
      starts_at: column('timestamptz', 'people.slot.starts_at'),
      // came or missed, once recorded.
      outcome: nullable('text', 'people.slot.outcome'),
    },
  },
  job_offer: {
    module: 'people',
    rows: 'Every offer, with how it was answered and not what it was for.',
    key: 'id',
    columns: {
      id: column('uuid', 'people.offer.id'),
      application_id: column('uuid', 'people.offer.candidate_id'),
      // made, accepted, declined or withdrawn.
      status: column('text', 'people.offer.status'),
      starts_on: nullable('date', 'people.offer.starts_on'),
      replied_at: nullable('timestamptz', 'people.offer.answered_at'),
      created_at: column('timestamptz', 'people.offer.created_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
