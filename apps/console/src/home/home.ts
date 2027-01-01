// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the console home shows a member (issue 173): what is waiting for
// them, and how the funder's grants stand. Each part is read only when the
// member holds the permission for it and its tool is on, and each is read on
// its own: a part that cannot be read never stops the rest. The page names it
// instead, so nobody is told that nothing waits when we could not look.
// Every count links to the list behind it, already filtered.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  addDays,
  formatDay,
  formatMoney,
  formatNumber,
  momentWords,
  readyModuleIds,
} from '@pixel-scientists/domain/platform';
import type { SwitchableModuleId } from '@pixel-scientists/domain/platform';
import {
  getTeam,
  listBreakGlassQueue,
  listUnreachedRecords,
} from '@pixel-scientists/domain/platform/team';
import { getMyTasks } from '@pixel-scientists/domain/tasks';
import { listApprovals } from '@pixel-scientists/domain/workflow';
import { listChecks, listScreeningMatches, listVisits } from '@pixel-scientists/assure/contracts';
import { getCaseOverview } from '@pixel-scientists/cases/contracts';
import { getProposalOverview, PROPOSAL_ENDING_DAYS } from '@pixel-scientists/connect/contracts';
import { getFieldOverview } from '@pixel-scientists/field/contracts';
import { comingKindLabels, dcaRoutes } from '@pixel-scientists/dca/contracts';
import { financeRoutes } from '@pixel-scientists/finance/contracts';
import { getFollowUpsWaiting } from '@pixel-scientists/forms/contracts';
import {
  comingKindLabels as fundraisingComingLabels,
  fundraisingRoutes,
} from '@pixel-scientists/fundraising/contracts';
import { fundsRoutes } from '@pixel-scientists/funds/contracts';
import { getGovernanceOverview } from '@pixel-scientists/governance/contracts';
import {
  getGrantOverview,
  getLadder,
  listReviews,
  listWaitingConversations,
} from '@pixel-scientists/grants/contracts';
import type { GrantTotals, GrantYears } from '@pixel-scientists/grants/contracts';
import { listDashboards, listReportDefinitions } from '@pixel-scientists/insight/contracts';
import { getAtlasTodo } from '@pixel-scientists/atlas/contracts';
import { getFinderTodo } from '@pixel-scientists/finder/contracts';
import { getMembershipOverview } from '@pixel-scientists/membership/contracts';
import { getProfile } from '@pixel-scientists/passport/contracts';
import type { TodoKind } from '@pixel-scientists/passport/contracts';
import { getRecruitmentOverview } from '@pixel-scientists/people/contracts';
import { getVolunteerOverview } from '@pixel-scientists/volunteers/contracts';
import {
  getBreachOverview,
  getDpiaOverview,
  getRequestOverview,
} from '@pixel-scientists/privacy/contracts';
import { money } from '@pixel-scientists/ui/tool';

import { callApi } from '../api.ts';

export type TaskTone = 'danger' | 'warning' | 'info';

/** One thing waiting for the member: how many, what, and where to deal with it. */
export interface Task {
  key: string;
  tone: TaskTone;
  count: number;
  /** What one and several of them are, such as "review to score" and "reviews to score". */
  one: string;
  other: string;
  detail: string;
  /** The list behind the count, filtered to them. */
  to: string;
  action: string;
}

export interface Home {
  tasks: readonly Task[];
  /** What could not be read, by name, such as "approvals". Empty when everything was. */
  unread: readonly string[];
  /** Whether something may be waiting that `tasks` does not have, because its part could not be read. */
  mayWait: boolean;
  /** The funder's grants as a whole, for a member who may read applications. */
  grants: GrantTotals | null;
  /** The funder's base currency, which the grant totals are in (#144). */
  currency: string;
  /** What the funder awarded and paid in each recent year, oldest first (#281). */
  years: GrantYears['years'] | null;
  /** The member's own live grants, when they are grants officer on any. */
  mine: { grants: number; late: number } | null;
  /**
   * A few figures from each tool the member works in (#412), so that a member
   * with nothing waiting still sees where their work stands. Each set comes
   * only from a tool that is on and that the member may open.
   */
  figures: readonly Figures[];
  /** The dashboards the member may open, latest changed first, for a member who reads reports. */
  dashboards: readonly HomeDashboard[] | null;
  /** The reports in use, latest changed first, for a member who reads reports. */
  reports: readonly HomeReport[] | null;
}

/** A few figures from one tool, with the page they come from. */
export interface Figures {
  key: string;
  title: string;
  /** The page behind the figures. */
  to: string;
  action: string;
  items: readonly { label: string; value: string; detail?: string }[];
}

/** A report the member may open from the home. */
export interface HomeReport {
  id: string;
  name: string;
  description: string | null;
  /** The day it last changed, as "3 January 2027". */
  changed: string;
}

/** A dashboard the member may open from the home. */
export interface HomeDashboard {
  id: string;
  name: string;
  description: string | null;
  tiles: number;
}

/** The most years the home charts; the grants register has the rest. */
export const HOME_YEARS = 5;

/** How many things waiting for the member the home lists before "Show all". */
export const HOME_TASKS = 8;

/**
 * How many rows of a list of things waiting show before the member asks for
 * all of them. Every row that is late or over a limit always shows, and a
 * list only a few rows longer than the limit shows whole: a button that
 * uncovers two rows is more work than reading them.
 */
export function tasksShownFirst(tasks: readonly Task[]): number {
  if (tasks.length <= HOME_TASKS + 2) return tasks.length;
  const urgent = tasks.filter((task) => task.tone === 'danger').length;
  const first = Math.max(HOME_TASKS, urgent);
  return tasks.length - first <= 2 ? tasks.length : first;
}

/** The most dashboards the home names; the rest are a link away. */
export const HOME_DASHBOARDS = 4;

/** The most reports the home names; the rest are a link away. */
export const HOME_REPORTS = 4;

/** How many days ahead the home looks for planned visits, as the due diligence overview does. */
export const HOME_VISIT_DAYS = 90;

/** The dates the home reads planned visits between: today and 90 days on. */
export const visitWindow = (today: string) => ({
  from: today,
  to: addDays(today, HOME_VISIT_DAYS),
});

/** What the home needs of the session. */
export interface HomeAccess {
  can: (permission: string) => boolean;
  on: (module: SwitchableModuleId) => boolean;
  /** What the organisation calls its data protection regulator. */
  regulator: string;
  /** The organisation's own day, `2027-02-26`. */
  today: string;
}

/**
 * Each part the home reads, in words that finish "We could not load", in the
 * order they are named. Something can wait for the member in a part marked
 * `waits`; the others only have figures or links.
 */
const PARTS = {
  reviews: { name: 'your reviews', waits: true },
  tasks: { name: 'your tasks', waits: true },
  approvals: { name: 'approvals', waits: true },
  ladder: { name: 'progress reports', waits: true },
  overview: { name: 'your grants', waits: true },
  messages: { name: 'messages from applicants', waits: true },
  payments: { name: 'payments', waits: true },
  owed: { name: 'money owed', waits: true },
  accounts: { name: 'your accounts package', waits: true },
  fundingMap: { name: 'the Funding Map', waits: true },
  bids: { name: 'your bids', waits: true },
  volunteers: { name: 'volunteering', waits: true },
  recruitment: { name: 'recruitment', waits: true },
  activities: { name: 'your projects', waits: true },
  fundraising: { name: 'fundraising', waits: true },
  membership: { name: 'membership', waits: true },
  funds: { name: 'funds', waits: true },
  checks: { name: 'due diligence checks', waits: true },
  matches: { name: 'sanctions matches', waits: true },
  visits: { name: 'planned visits', waits: false },
  requests: { name: 'rights requests', waits: true },
  breaches: { name: 'personal data breaches', waits: true },
  dpias: { name: 'impact assessments', waits: true },
  governance: { name: 'meetings', waits: true },
  field: { name: 'records from phones', waits: true },
  cases: { name: 'your cases', waits: true },
  emergencies: { name: 'emergency access to check', waits: true },
  unreached: { name: 'records nobody can open', waits: true },
  proposals: { name: 'changes agents proposed', waits: true },
  responses: { name: 'form responses', waits: true },
  profile: { name: "your organisation's profile", waits: true },
  team: { name: 'your team', waits: false },
  dashboards: { name: 'dashboards', waits: false },
  reports: { name: 'reports', waits: false },
} as const satisfies Record<string, { name: string; waits: boolean }>;

type Part = keyof typeof PARTS;

/** The API says there is nothing here for this member, which is an answer. Anything else is a failure to look. */
const isRefusal = (error: unknown) =>
  error instanceof ProblemError && (error.status === 403 || error.status === 404);

const order: Readonly<Record<TaskTone, number>> = { danger: 0, warning: 1, info: 2 };

export async function loadHome({ can, on, regulator, today }: HomeAccess): Promise<Home> {
  const grantsOn = on('grants');
  const readsGrants = grantsOn && can('grants.applications.read');
  const failed = new Set<Part>();
  /** A part's value, or null when there is none for this member or it could not be read. */
  const settle = <T>(part: Part, promise: Promise<T>): Promise<T | null> =>
    promise.catch((error: unknown) => {
      if (!isRefusal(error)) failed.add(part);
      return null;
    });
  const [
    reviews,
    approvals,
    ladder,
    overview,
    payments,
    myTasks,
    checks,
    matches,
    requests,
    breaches,
    dpias,
    governance,
    funds,
    profile,
    owed,
    accounts,
    fundingMap,
    bids,
    volunteers,
    recruitment,
    activities,
    fundraising,
    membership,
    dashboards,
    field,
    casework,
    emergencies,
    unreached,
    proposals,
    visits,
    team,
    reports,
    followUps,
    messages,
  ] = await Promise.all([
    grantsOn && can('grants.reviews.score') ? settle('reviews', callApi(listReviews, {})) : null,
    can('platform.approvals.decide')
      ? settle('approvals', callApi(listApprovals, { query: { view: 'to_decide' } }))
      : null,
    readsGrants ? settle('ladder', callApi(getLadder, { query: {} })) : null,
    // One read of the register for every grant figure on the page (#294).
    readsGrants ? settle('overview', callApi(getGrantOverview, {})) : null,
    // Payments wait for whoever makes the runs. A run to approve is among the approvals above.
    on('finance') && can('finance.payments.read') && can('finance.payment_runs.prepare')
      ? settle(
          'payments',
          callApi(financeRoutes.listPaymentRequests, { query: { status: 'waiting' } }),
        )
      : null,
    can('platform.tasks.use') ? settle('tasks', callApi(getMyTasks, {})) : null,
    on('assure') && can('assure.checklists.complete')
      ? settle('checks', callApi(listChecks, { query: {} }))
      : null,
    on('assure') && can('assure.screening.read')
      ? settle('matches', callApi(listScreeningMatches, { query: { status: 'open' } }))
      : null,
    on('privacy') && can('privacy.requests.manage')
      ? settle('requests', callApi(getRequestOverview, {}))
      : null,
    on('privacy') && can('privacy.breaches.manage')
      ? settle('breaches', callApi(getBreachOverview, {}))
      : null,
    on('privacy') && can('privacy.dpias.manage')
      ? settle('dpias', callApi(getDpiaOverview, {}))
      : null,
    // Only a member who runs meetings is asked to finish one.
    on('governance') && can('governance.records.read') && can('governance.meetings.manage')
      ? settle('governance', callApi(getGovernanceOverview, {}))
      : null,
    // Fund Accounting's to-do list is for whoever sets budgets or chooses funds.
    on('funds') &&
    can('funds.records.read') &&
    (can('funds.funds.manage') || can('funds.uses.manage'))
      ? settle('funds', callApi(fundsRoutes.getFundsOverview, {}))
      : null,
    // Only a member who looks after the organisation's own profile is asked to mend it.
    on('passport') && can('passport.profile.manage')
      ? settle('profile', callApi(getProfile, {}))
      : null,
    // Money owed is chased by whoever looks after it, and records are sent by whoever may.
    on('finance') && can('finance.payments.read') && can('finance.owed.manage')
      ? settle('owed', callApi(financeRoutes.getOwedOverview, {}))
      : null,
    on('finance') && can('finance.payments.read') && can('finance.accounts.send')
      ? settle('accounts', callApi(financeRoutes.getAccountsOverview, {}))
      : null,
    on('atlas') && can('atlas.map.read') ? settle('fundingMap', callApi(getAtlasTodo, {})) : null,
    // Bids waiting to be signed off are already among the approvals above.
    on('finder') && can('finder.bids.manage') ? settle('bids', callApi(getFinderTodo, {})) : null,
    on('volunteers') && can('volunteers.records.manage')
      ? settle('volunteers', callApi(getVolunteerOverview, {}))
      : null,
    // Whoever only scores has their own candidates here, and nothing else.
    on('people') && can('people.candidates.read')
      ? settle('recruitment', callApi(getRecruitmentOverview, {}))
      : null,
    // What projects need is for whoever runs them or buys for them.
    on('dca') && can('dca.records.read') && (can('dca.projects.manage') || can('dca.buying.manage'))
      ? settle('activities', callApi(dcaRoutes.getDcaOverview, {}))
      : null,
    // What supporters are waiting for is for whoever looks after them.
    on('fundraising') &&
    can('fundraising.records.read') &&
    (can('fundraising.gifts.manage') || can('fundraising.campaigns.manage'))
      ? settle('fundraising', callApi(fundraisingRoutes.getFundraisingOverview, {}))
      : null,
    // Applications a colleague has asked someone to approve are among the approvals above.
    on('membership') &&
    can('membership.records.read') &&
    (can('membership.records.manage') ||
      can('membership.applications.decide') ||
      can('membership.money.manage') ||
      can('membership.events.manage'))
      ? settle('membership', callApi(getMembershipOverview, {}))
      : null,
    on('insight') && can('insight.reports.read')
      ? settle('dashboards', callApi(listDashboards, {}))
      : null,
    on('field') && can('field.work.use') ? settle('field', callApi(getFieldOverview, {})) : null,
    on('cases') && can('cases.cases.read') ? settle('cases', callApi(getCaseOverview, {})) : null,
    can('platform.break_glass.review')
      ? settle('emergencies', callApi(listBreakGlassQueue, {}))
      : null,
    can('platform.break_glass.review')
      ? settle('unreached', callApi(listUnreachedRecords, {}))
      : null,
    on('connect') && can('connect.proposals.decide')
      ? settle('proposals', callApi(getProposalOverview, {}))
      : null,
    on('assure') && can('assure.visits.manage')
      ? settle('visits', callApi(listVisits, { query: visitWindow(today) }))
      : null,
    can('platform.members.manage') ? settle('team', callApi(getTeam, {})) : null,
    on('insight') && can('insight.reports.read')
      ? settle('reports', callApi(listReportDefinitions, {}))
      : null,
    on('forms') && can('forms.responses.read')
      ? settle('responses', callApi(getFollowUpsWaiting, {}))
      : null,
    readsGrants ? settle('messages', callApi(listWaitingConversations, { query: {} })) : null,
  ]);

  const tasks: Task[] = [];
  const add = (task: Task) => {
    if (task.count > 0) tasks.push(task);
  };

  if (reviews !== null) {
    const open = reviews.reviews.filter((review) => review.status === 'assigned');
    const due = open
      .map((review) => review.stage.reviewsDueOn)
      .filter((date): date is string => date !== null)
      .sort()[0];
    add({
      key: 'reviews',
      tone: 'warning',
      count: open.length,
      one: 'review to score',
      other: 'reviews to score',
      detail: due === undefined ? 'Assigned to you.' : `The first is due on ${words(due)}.`,
      to: '/reviews',
      action: 'Score them',
    });
  }
  if (myTasks !== null) {
    add({
      key: 'late_tasks',
      tone: 'danger',
      count: myTasks.counts.overdue,
      one: 'of your tasks is late',
      other: 'of your tasks are late',
      detail: 'Given to you on a record, and past the date it was due.',
      to: '/tasks?when=late',
      action: 'See them',
    });
    add({
      key: 'week_tasks',
      tone: 'info',
      count: myTasks.counts.dueThisWeek,
      one: 'of your tasks is due this week',
      other: 'of your tasks are due this week',
      detail: 'Given to you on a record, and due within seven days.',
      to: '/tasks?when=week',
      action: 'Plan them',
    });
  }
  if (approvals !== null) {
    add({
      key: 'approvals',
      tone: 'warning',
      count: approvals.requests.length,
      one: 'approval waiting for you',
      other: 'approvals waiting for you',
      detail:
        approvals.nextCursor === null
          ? 'Someone else asked, and you may decide.'
          : 'Someone else asked, and you may decide. There are more than shown.',
      to: '/approvals',
      action: 'Decide',
    });
  }
  if (messages !== null) {
    const { all, mine } = messages.counts;
    add({
      key: 'messages',
      tone: 'warning',
      count: all,
      one: 'conversation with new messages or emails to check',
      other: 'conversations with new messages or emails to check',
      detail:
        mine === 0
          ? 'From applicants and grantees, and waiting for somebody on your team.'
          : mine === all
            ? 'From applicants and grantees you look after.'
            : `From applicants and grantees. ${String(mine)} of them ${mine === 1 ? 'is' : 'are'} on what you look after.`,
      to: '/messages-waiting',
      action: 'Open them',
    });
  }
  if (checks !== null) {
    add({
      key: 'expired_checks',
      tone: 'danger',
      count: checks.counts.expired,
      one: 'due diligence check has expired',
      other: 'due diligence checks have expired',
      detail: 'Their checks are out of date. Start a new check for each.',
      to: '/assure/checks?status=expired',
      action: 'Check again',
    });
    add({
      key: 'expiring_checks',
      tone: 'warning',
      count: checks.counts.expiring,
      one: 'due diligence check expires soon',
      other: 'due diligence checks expire soon',
      detail: 'Start the next check before the current one runs out.',
      to: '/assure/checks?status=expiring',
      action: 'Plan them',
    });
    add({
      key: 'checks_under_way',
      tone: 'info',
      count: checks.counts.in_progress,
      one: 'due diligence check under way',
      other: 'due diligence checks under way',
      detail: 'Started and not yet finished.',
      to: '/assure/checks?status=in_progress',
      action: 'Finish them',
    });
  }
  if (matches !== null) {
    add({
      key: 'matches',
      tone: 'warning',
      count: matches.matches.length,
      one: 'possible sanctions match to review',
      other: 'possible sanctions matches to review',
      detail:
        matches.nextCursor === null
          ? 'Screening found a name like one on a sanctions list. Decide whether it is them.'
          : 'Screening found names like ones on a sanctions list. There are more than shown.',
      to: '/assure/matches',
      action: 'Review them',
    });
  }
  if (requests !== null) {
    add({
      key: 'requests_overdue',
      tone: 'danger',
      count: requests.overdue,
      one: 'rights request is overdue',
      other: 'rights requests are overdue',
      detail: 'Past the date the reply was due. Reply, or record why the clock is paused.',
      to: '/privacy?view=requests',
      action: 'Answer them',
    });
    add({
      key: 'requests_week',
      tone: 'warning',
      count: requests.dueThisWeek,
      one: 'rights request is due this week',
      other: 'rights requests are due this week',
      detail: 'Due today or within seven days.',
      to: '/privacy?view=requests',
      action: 'Answer them',
    });
    add({
      key: 'requests_reply',
      tone: 'warning',
      count: requests.awaitingReply,
      one: 'person is waiting for your reply about their data',
      other: 'people are waiting for your reply about their data',
      detail:
        requests.awaitingReply === 1
          ? 'They wrote to you last, from the portal.'
          : 'They wrote to you last, from the portal. The one due soonest opens first.',
      to:
        requests.awaitingFirst === null
          ? '/privacy?view=requests'
          : `/privacy?view=request&id=${requests.awaitingFirst}`,
      action: 'Reply to them',
    });
    if (can('privacy.holds.manage')) {
      add({
        key: 'holds_review',
        tone: 'warning',
        count: requests.holdsToReview,
        one: 'legal hold is due to be looked at again',
        other: 'legal holds are due to be looked at again',
        detail: 'Lift each one that has done its job, or set a new date.',
        to: '/privacy?view=holds',
        action: 'Look at them',
      });
    }
  }
  if (breaches !== null) {
    const first = breaches.clockRunning[0];
    if (first === undefined) {
      add({
        key: 'breaches_assess',
        tone: 'warning',
        count: breaches.steps.assess,
        one: 'personal data breach to assess',
        other: 'personal data breaches to assess',
        detail: `Decide how serious each one is, and whether the ${regulator} must be told.`,
        to: '/privacy?view=breaches',
        action: 'Assess them',
      });
    } else {
      add({
        key: 'breaches_clock',
        tone: 'danger',
        count: breaches.clockRunning.length,
        one: `breach may need reporting to the ${regulator}`,
        other: `breaches may need reporting to the ${regulator}`,
        detail:
          first.hoursRemaining < 0
            ? `The ${regulator} has not been told, and the 72 hours to do it have gone.`
            : `The ${regulator} has not been told, and the first has ${hours(first.hoursRemaining)} left of its 72.`,
        to: viewOf('breach', first.id, breaches.clockRunning.length),
        action: 'Act on them',
      });
    }
  }
  if (dpias !== null) {
    add({
      key: 'dpia_reviews',
      tone: 'warning',
      count: dpias.statuses.review_due,
      one: 'impact assessment is due for review',
      other: 'impact assessments are due for review',
      detail: 'Signed off, and past the date set to look at them again.',
      to: '/privacy?view=dpias',
      action: 'Review them',
    });
  }
  if (governance !== null) {
    const oldest = governance.unfinished[0];
    add({
      key: 'meetings',
      tone: 'info',
      count: governance.unfinishedCount,
      one: 'meeting to finish',
      other: 'meetings to finish',
      detail:
        oldest === undefined
          ? 'Record the decisions and attendance, then approve the minutes.'
          : `Record the decisions and attendance, then approve the minutes. The oldest was on ${words(oldest.heldOn)}.`,
      to: '/governance',
      action: 'Finish them',
    });
  }
  if (funds !== null) {
    const { fundsOver, fundsShort, awardsUnfunded, awardsUneven, chargesDue } = funds.todo;
    add({
      key: 'funds_over',
      tone: 'danger',
      count: fundsOver,
      one: 'fund is over its budget',
      other: 'funds are over their budgets',
      detail: 'More is spent and promised than the budget for this period.',
      to: '/funds?show=over',
      action: 'See which',
    });
    add({
      key: 'funds_short',
      tone: 'danger',
      count: fundsShort,
      one: 'fund has promised more than is left in it',
      other: 'funds have promised more than is left in them',
      detail: 'The awards and projects agreed come to more than the money in the fund.',
      to: '/funds?show=short',
      action: 'See which',
    });
    if (can('funds.uses.manage')) {
      add({
        key: 'award_funds',
        tone: 'warning',
        count: awardsUnfunded + awardsUneven,
        one: 'award or project needs its funds put right',
        other: 'awards or projects need their funds put right',
        detail: 'No fund to be paid from, or funds that do not add up to what it is worth.',
        to: '/funds/awards',
        action: 'Choose funds',
      });
    }
    if (can('funds.funds.manage')) {
      add({
        key: 'fund_charges',
        tone: 'info',
        count: chargesDue,
        one: 'charge on a fund is due',
        other: 'charges on funds are due',
        detail: 'Each one is worked out. Nothing is taken until you have checked it.',
        to: '/funds/charges',
        action: 'Check them',
      });
    }
  }
  if (activities !== null) {
    const { todo } = activities;
    if (can('dca.projects.manage')) {
      add({
        key: 'projects_over',
        tone: 'danger',
        count: todo.projectsOver,
        one: 'project is over its budget',
        other: 'projects are over their budgets',
        detail: 'More is spent and agreed than the budget.',
        to: '/activities?show=over',
        action: 'See which',
      });
      add({
        key: 'projects_late',
        tone: 'warning',
        count: todo.projectsLate,
        one: 'project has a late milestone',
        other: 'projects have a late milestone',
        detail: 'Say when it was reached, or give it a new day.',
        to: '/activities?show=late',
        action: 'See which',
      });
    }
    if (can('dca.buying.manage')) {
      add({
        key: 'contracts_over',
        tone: 'danger',
        count: todo.contractsOver,
        one: 'contract is past its last day',
        other: 'contracts are past their last day',
        detail: 'Record that it ended, or change its last day if it was extended.',
        to: '/activities/contracts?show=over',
        action: 'Open them',
      });
      add({
        key: 'contracts_ending',
        tone: 'info',
        count: todo.contractsEnding,
        one: 'contract is ending soon',
        other: 'contracts are ending soon',
        detail: 'Decide whether to renew or replace it while there is time.',
        to: '/activities/contracts?show=ending',
        action: 'Open them',
      });
      add({
        key: 'purchases_approved',
        tone: 'info',
        count: todo.purchasesApproved,
        one: 'approved purchase needs its contract recorded',
        other: 'approved purchases need their contracts recorded',
        detail: 'Until then the project does not count what it owes.',
        to: '/activities/buying?show=approved',
        action: 'Record them',
      });
    }
  }
  if (fundraising !== null) {
    const { todo } = fundraising;
    if (can('fundraising.gifts.manage')) {
      add({
        key: 'thanks_late',
        tone: 'danger',
        count: todo.thanksLate,
        one: 'supporter has waited too long for a thank-you',
        other: 'supporters have waited too long for a thank-you',
        detail: 'Their gift came in longer ago than you allow for saying thank you.',
        to: '/fundraising/thanks?show=late',
        action: 'Thank them',
      });
      add({
        key: 'promises_missed',
        tone: 'warning',
        count: todo.missed,
        one: 'regular gift or pledge has a payment missing',
        other: 'regular gifts and pledges have a payment missing',
        detail: 'Record it if it came in, ask the donor, or stop waiting for it.',
        to: '/fundraising/promises?show=missed',
        action: 'See which',
      });
      add({
        key: 'thanks_waiting',
        tone: 'info',
        count: todo.toThank - todo.thanksLate,
        one: 'supporter to thank',
        other: 'supporters to thank',
        detail: 'Email or print a letter, or note that you thanked them yourself.',
        to: '/fundraising/thanks',
        action: 'Thank them',
      });
    }
    if (can('fundraising.campaigns.manage')) {
      add({
        key: 'asks_late',
        tone: 'warning',
        count: todo.asksLate,
        one: 'ask in the pipeline has something late',
        other: 'asks in the pipeline have something late',
        detail: 'A next step or a decision is past its day.',
        to: '/fundraising/asks?show=late',
        action: 'Open the pipeline',
      });
    }
  }
  if (membership !== null) {
    const { waiting } = membership;
    if (can('membership.applications.decide')) {
      add({
        key: 'member_applications',
        tone: 'warning',
        count: waiting.applications,
        one: 'membership application to answer',
        other: 'membership applications to answer',
        detail: 'Accept them, or say why not.',
        to: '/membership/applications?status=waiting',
        action: 'Answer them',
      });
    }
    if (can('membership.records.manage')) {
      add({
        key: 'members_over',
        tone: 'warning',
        count: waiting.over,
        one: 'member has run out of time to renew',
        other: 'members have run out of time to renew',
        detail: 'Ask them once more, or let their membership lapse.',
        to: '/membership/members?standing=over',
        action: 'See who',
      });
    }
    if (can('membership.money.manage')) {
      add({
        key: 'members_owe',
        tone: 'warning',
        count: waiting.overdue,
        one: 'membership payment is late',
        other: 'membership payments are late',
        detail: 'Asked for, and past the day it was due.',
        to: '/membership/money?status=overdue',
        action: 'See them',
      });
    }
    if (can('membership.events.manage')) {
      add({
        key: 'members_attendance',
        tone: 'info',
        count: waiting.attendance,
        one: 'members’ event has no attendance recorded',
        other: 'members’ events have no attendance recorded',
        detail: 'They have happened. Say who came.',
        to: '/membership/events?when=past',
        action: 'Record it',
      });
    }
  }
  if (owed !== null) {
    add({
      key: 'owed',
      tone: 'warning',
      count: owed.counts.readyToChase,
      one: 'late payment to chase',
      other: 'late payments to chase',
      detail: 'Money owed to you, late, and nobody has been in touch lately.',
      to: '/payments/owed?show=chase',
      action: 'Chase them',
    });
  }
  if (accounts?.link) {
    add({
      key: 'accounts_refused',
      tone: 'warning',
      count: accounts.counts.failed,
      one: 'record refused by your accounts package',
      other: 'records refused by your accounts package',
      detail: 'It did not take them. Each says why.',
      to: '/payments/accounts/records?show=failed',
      action: 'Put them right',
    });
  }
  if (field !== null) {
    add({
      key: 'phone_clashes',
      tone: 'warning',
      count: field.waitingCount,
      one: 'record from a phone needs a choice',
      other: 'records from phones need a choice',
      detail: 'A colleague changed the same answers while the phone was out.',
      to: `/field/sent?status=waiting${field.whose === 'everyone' ? '&whose=everyone' : ''}`,
      action: 'Choose between them',
    });
  }
  if (profile !== null) {
    const todo = (kind: TodoKind) => profile.todo.filter((each) => each.kind === kind);
    const waiting = todo('share_waiting');
    const [first] = waiting;
    if (first !== undefined && first.id !== null) {
      add({
        key: 'profile_shares',
        tone: 'warning',
        count: waiting.length,
        one: 'request for your profile is waiting',
        other: 'requests for your profile are waiting',
        detail: 'Choose what goes, then approve it or say no. Nothing is sent before that.',
        to:
          waiting.length === 1
            ? `/organisation-profile/shares/${first.id}`
            : '/organisation-profile/shares',
        action: 'Answer them',
      });
    }
    add({
      key: 'profile_run_out',
      tone: 'danger',
      count: todo('document_run_out').length,
      one: 'document in your profile has run out',
      other: 'documents in your profile have run out',
      detail: 'Funders you share with are told the date. Add the new version.',
      to: '/organisation-profile/documents?status=run_out',
      action: 'Replace them',
    });
    add({
      key: 'profile_running_out',
      tone: 'info',
      count: todo('document_running_out').length,
      one: 'document in your profile runs out soon',
      other: 'documents in your profile run out soon',
      detail: 'Add the new version before the date passes.',
      to: '/organisation-profile/documents?status=running_out',
      action: 'Renew them',
    });
  }
  if (proposals !== null) {
    add({
      key: 'agent_proposals',
      tone: proposals.endingSoon > 0 ? 'warning' : 'info',
      count: proposals.waiting,
      one: 'change an agent proposed',
      other: 'changes agents proposed',
      detail:
        proposals.endingSoon > 0
          ? `Nothing changes until someone decides, and ${proposals.endingSoon === 1 ? 'one runs' : `${String(proposals.endingSoon)} run`} out within ${String(PROPOSAL_ENDING_DAYS)} days.`
          : 'Nothing changes until someone who could make the change decides.',
      to: '/integrations/proposals',
      action: 'Decide on them',
    });
  }
  if (emergencies !== null) {
    add({
      key: 'emergency_access',
      tone: 'danger',
      count: emergencies.grants.length,
      one: 'use of emergency access needs checking',
      other: 'uses of emergency access need checking',
      detail: 'Somebody opened a restricted record, and nobody has said whether it was right to.',
      to: '/emergency-access',
      action: 'Check them',
    });
  }
  if (unreached !== null) {
    add({
      key: 'unreached_records',
      tone: 'warning',
      count: unreached.records.length,
      one: 'restricted record has nobody on it',
      other: 'restricted records have nobody on them',
      detail: 'Everyone who could open it has left or changed role.',
      to: '/emergency-access',
      action: 'Give them to someone',
    });
  }
  if (casework !== null) {
    if (can('cases.cases.allocate')) {
      add({
        key: 'case_referrals',
        tone: 'warning',
        count: casework.toDecideCount,
        one: 'referral needs a decision',
        other: 'referrals need a decision',
        detail: 'Someone has asked for help and nobody has answered yet.',
        to: '/cases/all?state=referred&sort=oldest',
        action: 'Decide them',
      });
    }
    add({
      key: 'case_form_referrals',
      tone: 'info',
      count: casework.formCount,
      one: 'referral came in from a form',
      other: 'referrals came in from a form',
      detail: 'Check each one before it becomes a case.',
      to: '/cases/referrals',
      action: 'Check them',
    });
    add({
      key: 'late_cases',
      tone: 'warning',
      count: casework.lateCount,
      one: 'of your cases is late',
      other: 'of your cases are late',
      detail: 'Past the time your service sets for contact, a review or a start.',
      to: '/cases/all?view=mine&only=late',
      action: 'Open them',
    });
  }
  if (fundingMap !== null) {
    add({
      key: 'gaps_due',
      tone: 'warning',
      count: fundingMap.myGapsDue,
      one: 'funding gap of yours is due another look',
      other: 'funding gaps of yours are due another look',
      detail: 'See who funds the place and cause now, and move the gap on.',
      to: '/funding-map/gaps?show=due',
      action: 'Look again',
    });
    // Only whoever keeps the settings can ask for a source to be put right.
    if (can('atlas.settings.manage')) {
      add({
        key: 'grants_data_failing',
        tone: 'info',
        count: fundingMap.failing.length,
        one: 'source of open grants data did not load',
        other: 'sources of open grants data did not load',
        detail: 'The Funding Map still shows the last good copy.',
        to: '/funding-map/sources',
        action: 'See why',
      });
    }
  }
  if (volunteers !== null) {
    const { waiting } = volunteers;
    add({
      key: 'volunteer_applications',
      tone: 'warning',
      count: waiting.applications,
      one: 'person has applied to volunteer',
      other: 'people have applied to volunteer',
      detail: 'Each is waiting to hear what happens next.',
      to: '/volunteers/applications',
      action: 'Answer them',
    });
    add({
      key: 'volunteer_checks',
      tone: 'warning',
      count: waiting.lapsed,
      one: 'volunteer check has lapsed',
      other: 'volunteer checks have lapsed',
      detail: 'A reference, a check or training their role asks for is out of date.',
      to: '/volunteers/checks?state=lapsed',
      action: 'See whose',
    });
    add({
      key: 'volunteer_records',
      tone: 'info',
      count: waiting.hours + waiting.attendance,
      one: 'record of volunteers’ time to finish',
      other: 'records of volunteers’ time to finish',
      detail: 'Hours to confirm, and shifts with who came still to record.',
      to: '/volunteers',
      action: 'Finish them',
    });
  }
  if (recruitment !== null) {
    const { waiting } = recruitment;
    add({
      key: 'candidates_to_score',
      tone: 'warning',
      count: waiting.mine,
      one: 'candidate for you to score',
      other: 'candidates for you to score',
      detail: 'You are on the panel for the job.',
      to: '/recruitment/scoring',
      action: 'Score them',
    });
    if (can('people.candidates.manage')) {
      add({
        key: 'recruitment_steps',
        tone: 'info',
        count:
          waiting.noSlot +
          waiting.attendance +
          waiting.checksToSee +
          waiting.referencesToRead +
          waiting.noOutcome,
        one: 'recruitment step to finish',
        other: 'recruitment steps to finish',
        detail:
          'Interview times, who came, checks to see, references to read and outcomes to give.',
        to: '/recruitment',
        action: 'See which',
      });
    }
  }
  if (bids !== null) {
    const { counts } = bids;
    add({
      key: 'bids_late',
      tone: 'danger',
      count: counts.bid_late + counts.report_late,
      one: 'bid or report to a funder is late',
      other: 'bids or reports to funders are late',
      detail: 'Past the day the funder asked for. Send it, or put the date right.',
      to: '/bid-manager',
      action: 'See which',
    });
    add({
      key: 'bids_due',
      tone: 'warning',
      count: counts.bid_due + counts.report_due,
      one: 'bid or report to a funder is due soon',
      other: 'bids or reports to funders are due soon',
      detail: 'Finish it and send it before the funder’s deadline.',
      to: '/bid-manager',
      action: 'See which',
    });
    add({
      key: 'funds_closing',
      tone: 'info',
      count: counts.fund_closing,
      one: 'fund you meant to bid for closes soon',
      other: 'funds you meant to bid for close soon',
      detail: 'The fit check said to bid, and nobody has started.',
      to: '/bid-manager',
      action: 'See which',
    });
  }
  if (ladder !== null) {
    // Each links to its own step of the ladder, so the list has as many as this says (#1160).
    add({
      key: 'reports_to_escalate',
      tone: 'danger',
      count: ladder.counts.escalate,
      one: 'progress report is very late and should be escalated',
      other: 'progress reports are very late and should be escalated',
      detail: 'Each is past the number of days late its round allows before that.',
      to: '/progress-reports?step=escalate',
      action: 'See which',
    });
    add({
      key: 'late_reports',
      tone: 'warning',
      count: ladder.counts.overdue,
      one: 'progress report is late',
      other: 'progress reports are late',
      detail: 'Send the grantees a reminder.',
      to: '/progress-reports?step=overdue',
      action: 'Chase them',
    });
    add({
      key: 'to_review',
      tone: 'info',
      count: ladder.counts.to_review,
      one: 'progress report to review',
      other: 'progress reports to review',
      detail: 'Sent by grantees and waiting for you to accept or send back.',
      to: '/progress-reports?step=to_review',
      action: 'Review them',
    });
  }
  if (overview !== null && can('grants.decisions.release')) {
    add({
      key: 'to_release',
      tone: 'info',
      count: overview.unreleased,
      one: 'award decision not sent',
      other: 'award decisions not sent',
      detail: 'Awards decided but not yet released to the applicant.',
      to: '/grants?status=to_release',
      action: 'Release them',
    });
  }
  if (followUps !== null) {
    const { mine, nobodys, places } = followUps;
    // The responses of the one form they are all to, else the list of forms, which only somebody
    // who builds forms can open. Anyone else goes to the form with the most to do (#1193).
    const responsesOf = ({ formId, mostFormId }: typeof mine) => {
      const to = formId ?? (can('forms.forms.manage') ? null : mostFormId);
      return to === null ? '/forms' : `/forms/${to}/responses`;
    };
    add({
      key: 'form_responses',
      tone: 'warning',
      count: mine.count,
      one: 'form response for you to follow up',
      other: 'form responses for you to follow up',
      detail: 'Given to you, and not yet marked as done.',
      to: responsesOf(mine),
      action: 'Follow them up',
    });
    // Only a member who may hand responses out is told of the ones nobody has.
    if (can('forms.responses.manage')) {
      add({
        key: 'form_responses_nobody',
        tone: 'info',
        count: nobodys.count,
        one: 'form response nobody has picked up',
        other: 'form responses nobody has picked up',
        detail: 'Sent to a form you follow up. Take them, or give them to someone.',
        to: responsesOf(nobodys),
        action: 'Hand them out',
      });
      add({
        key: 'form_places',
        tone: 'info',
        count: places.count,
        one: 'place free for somebody on a waiting list',
        other: 'places free for people on a waiting list',
        detail: 'Someone gave up a place on a form, or you added more places.',
        to: responsesOf(places),
        action: 'Give them out',
      });
    }
  }
  if (payments !== null) {
    // Payees, not payments: two payments to one payee wait for the same bank details.
    // Counted by the server where there are more payments waiting than its list holds.
    const unready =
      payments.totals?.notPayable.payees ??
      new Set(
        payments.requests
          .filter((request) => !request.payable)
          .map((request) => request.payeePartyId),
      ).size;
    // Payments counts one that would go back to the details it came back from as not ready (#285).
    const again = payments.requests.filter(
      (request) => request.payable && request.paysAgain?.sameDetails === true,
    ).length;
    const details =
      unready === 0
        ? 'Every payee has bank details in use.'
        : `${String(unready)} ${unready === 1 ? 'payee has' : 'payees have'} no bank details in use yet.`;
    add({
      key: 'payments',
      tone: 'info',
      count: payments.totals?.payments ?? payments.requests.length,
      one: 'payment waiting to be paid',
      other: 'payments waiting to be paid',
      detail:
        again === 0
          ? details
          : `${details} ${String(again)} would go to the same bank details ${again === 1 ? 'it' : 'they'} came back from.`,
      to: '/payments',
      action: 'Make a payment run',
    });
  }

  const figures: Figures[] = [];
  const count = (value: number) => formatNumber(value);

  // A reviewer's own reviews: how many they were given, how many are in, and the next date.
  if (reviews !== null && reviews.reviews.length > 0) {
    const open = reviews.reviews.filter((review) => review.status === 'assigned');
    const submitted = reviews.reviews.filter((review) => review.status === 'submitted');
    const next = open
      .filter((review) => review.stage.reviewsDueOn !== null)
      .sort((a, b) => (a.stage.reviewsDueOn ?? '').localeCompare(b.stage.reviewsDueOn ?? ''))[0];
    const due = next?.stage.reviewsDueOn ?? null;
    figures.push({
      key: 'reviews',
      title: 'Your reviews',
      to: '/reviews',
      action: 'See your reviews',
      items: [
        { label: 'Given to you', value: count(reviews.reviews.length) },
        {
          label: 'Submitted',
          value: count(submitted.length),
          detail: open.length === 0 ? 'Every one is in' : `${count(open.length)} still to score`,
        },
        {
          label: 'Next due',
          value: due === null ? 'No date set' : words(due),
          ...(next !== undefined && { detail: `${next.programme.title}, ${next.round.title}` }),
        },
      ],
    });
  }

  // Due diligence: the checks, the screening matches and the visits ahead, each for who may see it.
  const assure: Figures['items'][number][] = [];
  if (checks !== null) {
    assure.push(
      { label: 'Checks under way', value: count(checks.counts.in_progress) },
      {
        label: 'Checks complete',
        value: count(checks.counts.complete),
        detail:
          checks.counts.expiring === 0
            ? 'None runs out soon'
            : `${count(checks.counts.expiring)} ${checks.counts.expiring === 1 ? 'runs' : 'run'} out soon`,
      },
    );
  }
  if (matches !== null) {
    assure.push({
      label: 'Possible matches to review',
      value: `${count(matches.matches.length)}${matches.nextCursor === null ? '' : ' or more'}`,
    });
  }
  if (visits !== null) {
    const planned = visits.visits
      .filter((visit) => visit.planned)
      .sort((a, b) => a.visitedOn.localeCompare(b.visitedOn));
    const first = planned[0];
    assure.push({
      label: 'Visits planned',
      value: `${count(planned.length)}${visits.nextCursor === null ? '' : ' or more'}`,
      detail:
        first === undefined
          ? `None in the next ${String(HOME_VISIT_DAYS)} days`
          : `The next is on ${words(first.visitedOn)}, to ${first.organisationName}`,
    });
  }
  // One figure on its own says little, so the set waits for a second.
  if (assure.length > 1) {
    figures.push({
      key: 'assure',
      title: 'Due diligence',
      to: '/assure',
      action: 'Open due diligence',
      items: assure,
    });
  }

  // Casework: the member's own cases, and those that have yet to start.
  if (
    casework !== null &&
    casework.toDecideCount + casework.waitingCount + casework.openCount > 0
  ) {
    figures.push({
      key: 'cases',
      title: 'Your cases',
      to: '/cases',
      action: 'Open Case Management',
      items: [
        {
          label: 'Your open work',
          value: count(casework.mineCount),
          detail:
            casework.lateCount === 0
              ? 'None of it is late'
              : `${count(casework.lateCount)} late for contact, a review or a start`,
        },
        { label: 'Your actions to do', value: count(casework.actionCount) },
        {
          label: 'Waiting to start',
          value: count(casework.waitingCount),
          detail: 'Accepted, not started yet',
        },
      ],
    });
  }

  // Projects, for whoever runs them or buys for them. The money is in the organisation's own currency.
  if (activities !== null && activities.openProjects > 0) {
    const own = activities.totals.find(({ currency }) => currency === activities.currency);
    const next = activities.coming.find((item) => !item.late);
    figures.push({
      key: 'activities',
      title: 'Activities',
      to: '/activities',
      action: 'Open activities',
      items: [
        { label: 'Projects under way', value: count(activities.openProjects) },
        ...(own === undefined
          ? []
          : [
              {
                label: 'Spent on them',
                value: formatMoney({ amountMinor: own.spentMinor, currency: own.currency }),
                ...(own.budgetMinor !== null && {
                  detail: `Of ${formatMoney({ amountMinor: own.budgetMinor, currency: own.currency })} budgeted`,
                }),
              },
            ]),
        {
          label: 'Next date',
          value: next === undefined ? 'Nothing soon' : words(next.on),
          detail:
            next === undefined
              ? `Nothing falls in the next ${count(activities.warnDays)} days`
              : `${comingKindLabels[next.kind]}: ${next.title}`,
        },
      ],
    });
  }

  // What came in, for whoever records gifts or runs campaigns.
  if (fundraising !== null && (fundraising.gifts > 0 || fundraising.lastYearToDateMinor > 0)) {
    const { currency } = fundraising;
    const next = fundraising.coming.find((item) => !item.late);
    figures.push({
      key: 'fundraising',
      title: 'Fundraising',
      to: '/fundraising',
      action: 'Open fundraising',
      items: [
        {
          label: 'Raised this year',
          value: formatMoney({ amountMinor: fundraising.raisedMinor, currency }),
          detail: `${formatMoney({ amountMinor: fundraising.lastYearToDateMinor, currency })} by this day last year`,
        },
        {
          label: 'Donors this year',
          value: count(fundraising.donors),
          detail: `${count(fundraising.newDonors)} for the first time`,
        },
        {
          label: 'Next date',
          value: next === undefined ? 'Nothing soon' : words(next.on),
          detail:
            next === undefined
              ? `Nothing falls in the next ${count(fundraising.warnDays)} days`
              : `${fundraisingComingLabels[next.kind]}: ${next.title}`,
        },
      ],
    });
  }

  // Members, for whoever looks after them.
  if (membership !== null && membership.now.members > 0) {
    const { now, waiting, currency } = membership;
    figures.push({
      key: 'membership',
      title: 'Membership',
      to: '/membership',
      action: 'Open membership',
      items: [
        {
          label: 'Members',
          value: count(now.members),
          detail:
            now.organisations === 0
              ? 'All of them are people'
              : `${count(now.organisations)} of them organisations`,
        },
        {
          label: 'Paid this month',
          value: money(now.paidMinor, currency),
          detail: `${money(now.owedMinor, currency)} still owed`,
        },
        { label: 'Due to renew soon', value: count(waiting.renewals) },
      ],
    });
  }

  // The team, for a member who manages it: who is in, who has been asked, and the tools in use.
  if (team !== null) {
    const active = team.members.filter((member) => member.status === 'active').length;
    const suspended = team.members.length - active;
    const expires = team.invitations.map((invitation) => invitation.expiresAt).sort()[0];
    const tools = readyModuleIds.filter((id) => on(id)).length;
    figures.push({
      key: 'team',
      title: 'Your team',
      to: '/team',
      action: 'Manage the team',
      items: [
        {
          label: 'Team members',
          value: count(active),
          detail: suspended === 0 ? 'All of them can sign in' : `${count(suspended)} suspended`,
        },
        {
          label: 'Invitations waiting',
          value: count(team.invitations.length),
          detail:
            expires === undefined
              ? 'Nobody is waiting to join'
              : `The first runs out on ${day(expires)}`,
        },
        {
          label: 'Tools switched on',
          value: count(tools),
          detail: `Of the ${count(readyModuleIds.length)} in Fairfold`,
        },
      ],
    });
  }

  const unread = (Object.keys(PARTS) as Part[]).filter((part) => failed.has(part));

  return {
    unread: unread.map((part) => PARTS[part].name),
    mayWait: unread.some((part) => PARTS[part].waits),
    tasks: tasks.sort((a, b) => order[a.tone] - order[b.tone]),
    figures,
    reports:
      reports === null
        ? null
        : reports.reports
            .filter((report) => report.archivedAt === null)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map(({ id, name, description, updatedAt }) => ({
              id,
              name,
              description,
              changed: day(updatedAt),
            })),
    grants: overview?.totals ?? null,
    currency: overview?.currency ?? 'GBP',
    years: overview === null ? null : overview.years.slice(-HOME_YEARS),
    mine:
      overview === null || overview.mine.live === 0
        ? null
        : { grants: overview.mine.live, late: overview.mine.late },
    dashboards:
      dashboards === null
        ? null
        : [...dashboards.dashboards]
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map(({ id, name, description, tiles }) => ({ id, name, description, tiles })),
  };
}

/** Hours as words: "1 hour", "30 hours". */
const hours = (count: number) => `${String(count)} hour${count === 1 ? '' : 's'}`;

/** One privacy record when there is only one, else the list it is in. */
const viewOf = (view: 'breach', id: string, count: number) =>
  count === 1 ? `/privacy?view=${view}&id=${id}` : '/privacy?view=breaches';

/** The day of a moment, where the member is, as "3 January 2027". */
const day = (moment: string) => momentWords(new Date(moment)).day;

/** A date as "3 January 2027". */
const words = (date: string): string => formatDay(date);
