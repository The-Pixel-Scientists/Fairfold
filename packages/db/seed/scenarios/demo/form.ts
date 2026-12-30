// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's application form (ADR 0051): what a community foundation
// would really ask, in ten sections, using most of the form engine. It opens
// with eligibility questions that stop an applicant who cannot be funded,
// then asks about the organisation, the contact, the project, who it is for,
// a section of the programme's own questions, outcomes, a budget, keeping
// people safe and a declaration. Some answers are for staff only, some name
// the applicant (so blind reviewers never see them), and some questions show
// only when an earlier answer calls for them.
//
// Every answer to it in hollinsea.ts is built by answers.ts.

const towns = [
  ['hollinsea', 'Hollinsea'],
  ['brantmoor', 'Brantmoor'],
  ['coldwell', 'Coldwell Staithes'],
  ['lowfellgate', 'Low Fellgate'],
  ['kettlewick', 'Kettlewick'],
  ['edderby', 'Edderby Colliery'],
  ['online', 'Online'],
] as const;

export type Town = (typeof towns)[number][0];

const options = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([value, label]) => ({ value, label }));

/** Answers only the applicant and staff see. */
const staffOnly = ['applicant', 'staff'] as const;

export const groups = [
  ['children', 'Children under 11'],
  ['young', 'Young people aged 11 to 18'],
  ['youngadults', 'Young adults aged 19 to 25'],
  ['adults', 'Adults of working age'],
  ['older', 'People over 65'],
  ['families', 'Families'],
  ['disabled', 'Disabled people'],
  ['carers', 'Carers'],
  ['outofwork', 'People out of work'],
  ['lowincome', 'People on low incomes'],
  ['newarrivals', 'Refugees, asylum seekers and other new arrivals'],
  ['english', 'People still learning English'],
] as const;

export type Group = (typeof groups)[number][0];

export const costTypes = [
  ['staff', 'Staff'],
  ['sessional', 'Sessional workers and tutors'],
  ['equipment', 'Equipment'],
  ['software', 'Software and subscriptions'],
  ['connectivity', 'Data and connectivity'],
  ['venue', 'Venue hire'],
  ['travel', 'Travel and transport'],
  ['food', 'Food and refreshments'],
  ['volunteers', 'Volunteer expenses'],
  ['training', 'Training'],
  ['publicity', 'Publicity'],
  ['overheads', 'Running costs'],
  ['other', 'Something else'],
] as const;

export type CostType = (typeof costTypes)[number][0];

export const policies = [
  ['safeguarding', 'Safeguarding'],
  ['equality', 'Equality, diversity and inclusion'],
  ['dataprotection', 'Data protection'],
  ['healthsafety', 'Health and safety'],
  ['volunteering', 'Volunteering'],
  ['complaints', 'Complaints'],
  ['environment', 'Environment'],
] as const;

export type Policy = (typeof policies)[number][0];

/** The programme's own section: Digital Inclusion asks about getting online. */
const gettingOnline = {
  id: 's_online',
  title: 'Getting people online',
  introduction:
    'This fund is about the devices, connection, skills and confidence people need to use the internet for themselves.',
  fields: [
    {
      id: 'f_barriers',
      type: 'multiple_choice',
      label: 'Which barriers will the project tackle?',
      hint: 'Choose all that apply.',
      required: true,
      classification: 'internal',
      options: options([
        ['device', 'Not having a device'],
        ['connection', 'No data or broadband'],
        ['skills', 'Basic digital skills'],
        ['confidence', 'Confidence and trust'],
        ['safety', 'Staying safe online, including scams'],
        ['access', 'Accessibility, such as captions or screen readers'],
        ['language', 'Language'],
        ['cost', 'The cost of devices or data'],
      ]),
      minSelections: 1,
    },
    {
      id: 'f_givesdevices',
      type: 'yes_no',
      label: 'Will you give or lend devices to people?',
      required: true,
      classification: 'internal',
    },
    {
      id: 'f_devices',
      type: 'number',
      label: 'How many devices will you give or lend over the project?',
      required: true,
      classification: 'internal',
      wholeNumber: true,
      min: 1,
      max: 5000,
      conditions: [{ field: 'f_givesdevices', equals: true }],
    },
    {
      id: 'f_devicemodel',
      type: 'single_choice',
      label: 'Will people keep the devices or borrow them?',
      required: true,
      classification: 'internal',
      options: options([
        ['keep', 'Keep them'],
        ['borrow', 'Borrow them'],
        ['both', 'Some of each'],
      ]),
      conditions: [{ field: 'f_givesdevices', equals: true }],
    },
    {
      id: 'f_wipe',
      type: 'yes_no',
      label: 'Will donated or returned devices be wiped to a recognised data erasure standard?',
      required: true,
      classification: 'internal',
      conditions: [{ field: 'f_givesdevices', equals: true }],
    },
    {
      id: 'f_framework',
      type: 'yes_no',
      label: "Will you track people's progress against a recognised digital skills framework?",
      required: true,
      classification: 'internal',
    },
    {
      id: 'f_aftercare',
      type: 'long_text',
      label: 'Where can people turn for help once the project ends, if they get stuck?',
      required: true,
      classification: 'internal',
      maxWords: 200,
    },
  ],
};

/** The programme's own section: Skills for Tomorrow asks about skills and where they lead. */
const skillsAndPathways = {
  id: 's_skills',
  title: 'Skills and pathways',
  introduction:
    'This fund is about skills that open doors to good local jobs, and about where people go next.',
  fields: [
    {
      id: 'f_skills',
      type: 'multiple_choice',
      label: 'Which skills will people learn?',
      hint: 'Choose all that apply.',
      required: true,
      classification: 'internal',
      options: options([
        ['coding', 'Coding and programming'],
        ['electronics', 'Electronics'],
        ['making', 'Digital making and design'],
        ['data', 'Working with data'],
        ['maths', 'Maths'],
        ['science', 'Science'],
        ['enterprise', 'Enterprise and running a business'],
        ['work', 'Digital skills for work'],
        ['green', 'Green and low carbon skills'],
        ['creative', 'Creative technology, such as music or video'],
      ]),
      minSelections: 1,
    },
    {
      id: 'f_level',
      type: 'dropdown',
      label: 'What level is the learning pitched at?',
      required: true,
      classification: 'internal',
      options: options([
        ['first', 'First steps, for complete beginners'],
        ['building', 'Building on some experience'],
        ['advanced', 'Working towards a qualification or a job'],
      ]),
    },
    {
      id: 'f_qualification',
      type: 'yes_no',
      label: 'Will people gain a recognised qualification, badge or award?',
      required: true,
      classification: 'internal',
    },
    {
      id: 'f_qualname',
      type: 'short_text',
      label: 'Which qualification, badge or award?',
      required: true,
      classification: 'internal',
      maxCharacters: 200,
      conditions: [{ field: 'f_qualification', equals: true }],
    },
    {
      id: 'f_pathway',
      type: 'long_text',
      label:
        'Where can people go next: further learning, volunteering, an apprenticeship or a job?',
      required: true,
      classification: 'internal',
      maxWords: 300,
    },
    {
      id: 'f_employers',
      type: 'yes_no',
      label: 'Are local employers involved?',
      required: true,
      classification: 'internal',
    },
    {
      id: 'f_employerhow',
      type: 'long_text',
      label: 'How will they be involved?',
      required: true,
      classification: 'internal',
      maxWords: 150,
      conditions: [{ field: 'f_employers', equals: true }],
    },
  ],
};

export type Focus = 'online' | 'skills';

/** The application form for a round of the programme with this focus. */
export function applicationForm(
  focus: Focus,
  amount: { readonly minMinor: number; readonly maxMinor: number; readonly hint: string },
) {
  return {
    sections: [
      {
        id: 's_start',
        title: 'Before you start',
        fields: [
          {
            id: 'f_welcome',
            type: 'content',
            body: 'This form takes most groups about an hour. Your answers save as you go, so you can come back to it. A few questions first, to check we can fund you: if we cannot, we will say why straight away.',
          },
          {
            id: 'f_area',
            type: 'yes_no',
            label:
              'Will the project mainly help people living in Hollinsea, Brantmoor, Coldwell Staithes, Low Fellgate, Kettlewick or Edderby Colliery?',
            required: true,
            classification: 'internal',
            eligibility: {
              stopWhen: false,
              explanation:
                'We only fund work for people living in Hollinsea and the five villages around it.',
            },
          },
          {
            id: 'f_orgtype',
            type: 'single_choice',
            label: 'What kind of organisation are you?',
            required: true,
            classification: 'internal',
            options: options([
              ['registered_charity', 'Registered charity'],
              ['charitable_incorporated_organisation', 'Charitable incorporated organisation'],
              ['community_interest_company', 'Community interest company'],
              ['company_limited_by_guarantee', 'Company limited by guarantee, not for profit'],
              ['community_benefit_society', 'Community benefit society'],
              ['unincorporated_group', 'Constituted community group'],
              ['school', 'School or parent teacher association'],
              ['business', 'A business that shares its profits'],
              ['individual', 'An individual'],
            ]),
            eligibility: {
              stopValues: ['business', 'individual'],
              explanation:
                'We fund not-for-profit groups only. Our website lists other funders who support individuals and businesses.',
            },
          },
          {
            id: 'f_bank',
            type: 'yes_no',
            label:
              'Does your organisation have a bank account in its own name, with at least two unrelated people to approve payments?',
            required: true,
            classification: 'internal',
            eligibility: {
              stopWhen: false,
              explanation:
                'We can only pay grants into an account in the organisation’s name, with two unrelated signatories.',
            },
          },
          {
            id: 'f_governing',
            type: 'yes_no',
            label: 'Do you have a governing document, such as a constitution, rules or articles?',
            required: true,
            classification: 'internal',
            eligibility: {
              stopWhen: false,
              explanation:
                'We need a governing document before we can fund you. Our community development team can help you write one.',
            },
          },
          {
            id: 'f_started',
            type: 'yes_no',
            label: 'Has the work you want us to fund already started?',
            required: true,
            classification: 'internal',
            eligibility: {
              stopWhen: true,
              explanation:
                'We cannot pay for work that has already started. Get in touch if you want to talk about a new phase.',
            },
          },
        ],
      },
      {
        id: 's_org',
        title: 'About your organisation',
        fields: [
          {
            id: 'f_orgname',
            type: 'short_text',
            label: 'Organisation name',
            required: true,
            identity: true,
            classification: 'personal',
            maxCharacters: 120,
          },
          {
            id: 'f_address',
            type: 'address',
            label: 'Address',
            required: true,
            identity: true,
            classification: 'personal',
          },
          {
            id: 'f_site',
            type: 'url',
            label: 'Website',
            identity: true,
            classification: 'personal',
          },
          {
            id: 'f_founded',
            type: 'date',
            label: 'When was your organisation set up?',
            hint: 'The month and year are enough: use the first of the month.',
            required: true,
            classification: 'internal',
          },
          {
            id: 'f_purpose',
            type: 'long_text',
            label: 'What does your organisation do, and who for?',
            required: true,
            classification: 'internal',
            maxWords: 200,
          },
          {
            id: 'f_staff',
            type: 'number',
            label: 'How many paid staff do you have?',
            hint: 'Count full and part time staff. Put 0 if you have none.',
            required: true,
            classification: 'internal',
            wholeNumber: true,
            min: 0,
            max: 500,
          },
          {
            id: 'f_volunteers',
            type: 'number',
            label: 'How many regular volunteers do you have?',
            required: true,
            classification: 'internal',
            wholeNumber: true,
            min: 0,
            max: 5000,
          },
          {
            id: 'f_income',
            type: 'currency',
            label: 'What was your total income in your last financial year?',
            hint: 'From your latest accounts. A new group can put 0.',
            required: true,
            classification: 'internal',
            audiences: staffOnly,
            maxMinor: 100_000_000_00,
          },
          {
            id: 'f_reserves',
            type: 'currency',
            label: 'How much do you hold in unrestricted reserves?',
            hint: 'Money you could spend on anything, not set aside for a purpose.',
            classification: 'internal',
            audiences: staffOnly,
            maxMinor: 100_000_000_00,
          },
          {
            id: 'f_policies',
            type: 'multiple_choice',
            label: 'Which of these policies does your organisation have?',
            hint: 'Choose all that apply. We may ask to see them.',
            classification: 'internal',
            options: options(policies),
          },
          {
            id: 'f_board',
            type: 'table',
            label: 'Who is on your board or management committee?',
            hint: 'We need at least three people, not related to each other.',
            identity: true,
            classification: 'personal',
            audiences: staffOnly,
            rowNoun: 'member',
            minRows: 3,
            maxRows: 15,
            columns: [
              { id: 'c_name', type: 'short_text', label: 'Name', maxCharacters: 100 },
              {
                id: 'c_role',
                type: 'dropdown',
                label: 'Role',
                options: options([
                  ['chair', 'Chair'],
                  ['vicechair', 'Vice chair'],
                  ['treasurer', 'Treasurer'],
                  ['secretary', 'Secretary'],
                  ['member', 'Trustee or committee member'],
                ]),
              },
              {
                id: 'c_brings',
                type: 'short_text',
                label: 'What they bring',
                required: false,
                maxCharacters: 120,
              },
            ],
          },
        ],
      },
      {
        id: 's_contact',
        title: 'Main contact',
        introduction: 'The person we should talk to about this application.',
        fields: [
          {
            id: 'f_contactname',
            type: 'short_text',
            label: 'Full name',
            required: true,
            identity: true,
            classification: 'personal',
            maxCharacters: 100,
          },
          {
            id: 'f_contactrole',
            type: 'short_text',
            label: 'Their role in the organisation',
            required: true,
            classification: 'internal',
            maxCharacters: 100,
          },
          {
            id: 'f_email',
            type: 'email',
            label: 'Email address',
            required: true,
            identity: true,
            classification: 'personal',
            audiences: staffOnly,
          },
          {
            id: 'f_phone',
            type: 'phone',
            label: 'Phone number',
            required: true,
            identity: true,
            classification: 'personal',
            audiences: staffOnly,
          },
          {
            id: 'f_contactby',
            type: 'single_choice',
            label: 'How would you like us to get in touch?',
            classification: 'internal',
            audiences: staffOnly,
            options: options([
              ['email', 'Email'],
              ['phone', 'Phone'],
              ['either', 'Either'],
            ]),
          },
          {
            id: 'f_access',
            type: 'long_text',
            label:
              'Is there anything we can do to make applying, or talking to us, easier for you?',
            hint: 'For example large print, a BSL interpreter, an interpreter for another language, or meeting in person.',
            classification: 'personal',
            audiences: staffOnly,
            maxWords: 150,
          },
        ],
      },
      {
        id: 's_project',
        title: 'Your project',
        fields: [
          {
            id: 'f_title',
            type: 'short_text',
            label: 'Project name',
            required: true,
            classification: 'internal',
            maxCharacters: 120,
          },
          {
            id: 'f_summary',
            type: 'long_text',
            label: 'Sum up your project in two or three sentences',
            hint: 'Our panel reads this first.',
            required: true,
            classification: 'internal',
            maxWords: 100,
          },
          {
            id: 'f_existing',
            type: 'yes_no',
            label: 'Have you run this kind of activity before?',
            required: true,
            classification: 'internal',
          },
          {
            id: 'f_sofar',
            type: 'long_text',
            label: 'What did it achieve, and what have you learned from it?',
            required: true,
            classification: 'internal',
            maxWords: 250,
            conditions: [{ field: 'f_existing', equals: true }],
          },
          {
            id: 'f_need',
            type: 'long_text',
            label: 'Why is the project needed? What evidence do you have?',
            hint: 'Tell us what people have told you, local figures, waiting lists, or gaps in what is on offer.',
            required: true,
            classification: 'internal',
            maxWords: 400,
          },
          {
            id: 'f_activities',
            type: 'long_text',
            label: 'What will happen, how often, and where?',
            required: true,
            classification: 'internal',
            maxWords: 400,
          },
          {
            id: 'f_towns',
            type: 'multiple_choice',
            label: 'Where will it take place?',
            required: true,
            classification: 'internal',
            options: options(towns),
            minSelections: 1,
          },
          {
            id: 'f_start',
            type: 'date',
            label: 'When will the project start?',
            required: true,
            classification: 'internal',
          },
          {
            id: 'f_end',
            type: 'date',
            label: 'When will it end?',
            required: true,
            classification: 'internal',
          },
          {
            id: 'f_partners',
            type: 'table',
            label: 'Who will you work with?',
            hint: 'Other groups, schools, services or businesses. Leave this empty if no one.',
            classification: 'internal',
            rowNoun: 'partner',
            maxRows: 10,
            columns: [
              { id: 'c_name', type: 'short_text', label: 'Organisation', maxCharacters: 120 },
              { id: 'c_role', type: 'short_text', label: 'What they will do', maxCharacters: 200 },
              {
                id: 'c_agreed',
                type: 'dropdown',
                label: 'Agreed?',
                options: options([
                  ['agreed', 'Agreed'],
                  ['talking', 'Still talking'],
                ]),
              },
            ],
          },
        ],
      },
      {
        id: 's_people',
        title: 'Who will benefit',
        fields: [
          {
            id: 'f_people',
            type: 'number',
            label: 'How many people will take part directly?',
            required: true,
            classification: 'internal',
            wholeNumber: true,
            min: 1,
            max: 100_000,
          },
          {
            id: 'f_groups',
            type: 'multiple_choice',
            label: 'Who is the project mainly for?',
            hint: 'Choose up to five.',
            required: true,
            classification: 'internal',
            options: options(groups),
            minSelections: 1,
            maxSelections: 5,
          },
          {
            id: 'f_reach',
            type: 'long_text',
            label:
              'How will you reach people who would not usually come, and make it easy for them to take part?',
            required: true,
            classification: 'internal',
            maxWords: 300,
          },
          {
            id: 'f_together',
            type: 'long_text',
            label: 'How will the project bring together people who would not otherwise meet?',
            required: true,
            classification: 'internal',
            maxWords: 300,
          },
          {
            id: 'f_voice',
            type: 'long_text',
            label: 'How have the people it is for shaped the project?',
            required: true,
            classification: 'internal',
            maxWords: 250,
          },
        ],
      },
      focus === 'online' ? gettingOnline : skillsAndPathways,
      {
        id: 's_outcomes',
        title: 'The difference it will make',
        fields: [
          {
            id: 'f_outcomes',
            type: 'table',
            label: 'What will change for people, and how will you know?',
            hint: 'Up to five changes. We will ask about them in your progress reports.',
            required: true,
            classification: 'internal',
            rowNoun: 'change',
            minRows: 1,
            maxRows: 5,
            columns: [
              { id: 'c_change', type: 'short_text', label: 'The change', maxCharacters: 200 },
              {
                id: 'c_measure',
                type: 'short_text',
                label: 'How you will know',
                maxCharacters: 200,
              },
              {
                id: 'c_target',
                type: 'number',
                label: 'How many people',
                wholeNumber: true,
                min: 1,
                max: 100_000,
              },
            ],
          },
          {
            id: 'f_lasting',
            type: 'long_text',
            label: 'What will last once the grant has been spent?',
            required: true,
            classification: 'internal',
            maxWords: 250,
          },
          {
            id: 'f_learning',
            type: 'long_text',
            label: 'How will you share what you learn with other groups?',
            classification: 'internal',
            maxWords: 150,
          },
        ],
      },
      {
        id: 's_budget',
        title: 'Budget',
        fields: [
          {
            id: 'f_budgetnote',
            type: 'content',
            body: 'List what our grant would pay for, one cost to a row. The total must be the amount you ask for. We do not pay for things you have already bought, loan repayments, or religious or political activity.',
          },
          {
            id: 'f_budget',
            type: 'table',
            label: 'What will the grant pay for?',
            required: true,
            classification: 'internal',
            rowNoun: 'cost',
            minRows: 1,
            maxRows: 20,
            columns: [
              { id: 'c_item', type: 'short_text', label: 'Cost', maxCharacters: 120 },
              {
                id: 'c_type',
                type: 'dropdown',
                label: 'Type of cost',
                options: options(costTypes),
              },
              {
                id: 'c_cost',
                type: 'currency',
                label: 'Amount',
                minMinor: 1_00,
                maxMinor: amount.maxMinor,
                total: true,
                mustEqual: 'f_amount',
              },
            ],
          },
          {
            id: 'f_amount',
            type: 'currency',
            label: 'How much are you asking us for?',
            hint: amount.hint,
            required: true,
            classification: 'internal',
            minMinor: amount.minMinor,
            maxMinor: amount.maxMinor,
          },
          {
            id: 'f_total',
            type: 'currency',
            label: 'What is the total cost of the project?',
            hint: 'Including money from anyone else.',
            required: true,
            classification: 'internal',
            maxMinor: 10_000_000_00,
          },
          {
            id: 'f_otherfunding',
            type: 'yes_no',
            label: 'Is anyone else paying towards the project?',
            required: true,
            classification: 'internal',
          },
          {
            id: 'f_funders',
            type: 'table',
            label: 'Who else is paying, and how much?',
            required: true,
            classification: 'internal',
            rowNoun: 'funder',
            minRows: 1,
            maxRows: 10,
            columns: [
              { id: 'c_funder', type: 'short_text', label: 'Funder', maxCharacters: 120 },
              { id: 'c_amount', type: 'currency', label: 'Amount', total: true },
              {
                id: 'c_status',
                type: 'dropdown',
                label: 'Status',
                options: options([
                  ['confirmed', 'Confirmed'],
                  ['applied', 'Applied, waiting to hear'],
                  ['planned', 'Not applied yet'],
                ]),
              },
            ],
            conditions: [{ field: 'f_otherfunding', equals: true }],
          },
          {
            id: 'f_inkind',
            type: 'long_text',
            label: 'Will you have any help in kind, such as free rooms or donated equipment?',
            classification: 'internal',
            maxWords: 100,
          },
          {
            id: 'f_vat',
            type: 'yes_no',
            label: 'Can your organisation reclaim VAT?',
            hint: 'If you can, leave VAT out of your costs.',
            required: true,
            classification: 'internal',
            audiences: staffOnly,
          },
        ],
      },
      {
        id: 's_safe',
        title: 'Keeping people safe',
        fields: [
          {
            id: 'f_vulnerable',
            type: 'yes_no',
            label: 'Will the project work with children, young people or adults at risk?',
            required: true,
            classification: 'internal',
          },
          {
            id: 'f_safeguarding',
            type: 'long_text',
            label: 'How will you keep them safe?',
            hint: 'Who your safeguarding lead is, the checks you will make, and what happens if someone raises a concern.',
            required: true,
            classification: 'internal',
            maxWords: 250,
            conditions: [{ field: 'f_vulnerable', equals: true }],
          },
          {
            id: 'f_dbs',
            type: 'yes_no',
            label:
              'Will everyone who needs a DBS check have one before they start working with people?',
            required: true,
            classification: 'internal',
            conditions: [{ field: 'f_vulnerable', equals: true }],
          },
          {
            id: 'f_risks',
            type: 'table',
            label: 'What could get in the way, and what will you do about it?',
            classification: 'internal',
            rowNoun: 'risk',
            maxRows: 6,
            columns: [
              {
                id: 'c_risk',
                type: 'short_text',
                label: 'What could go wrong',
                maxCharacters: 150,
              },
              {
                id: 'c_likely',
                type: 'dropdown',
                label: 'How likely',
                options: options([
                  ['low', 'Low'],
                  ['medium', 'Medium'],
                  ['high', 'High'],
                ]),
              },
              { id: 'c_plan', type: 'short_text', label: 'What you will do', maxCharacters: 200 },
            ],
          },
        ],
      },
      {
        id: 's_declare',
        title: 'Declaration',
        fields: [
          {
            id: 'f_declarenote',
            type: 'content',
            body: 'Hollinsea Community Foundation uses what you tell us to assess this application, to manage any grant we make, and to report on our work, as our privacy notice explains. We may check what you tell us with the Charity Commission, Companies House or your references.',
          },
          {
            id: 'f_confirm',
            type: 'multiple_choice',
            label: 'Please confirm each of these',
            required: true,
            classification: 'internal',
            options: options([
              ['true', 'What I have told you is true and complete, as far as I know'],
              ['authority', 'I have the authority to apply for the organisation'],
              [
                'report',
                'If funded, we will report on how the grant was spent and what it achieved',
              ],
              ['repay', 'We will repay any money not spent on the project'],
            ]),
            minSelections: 4,
          },
          {
            id: 'f_declname',
            type: 'short_text',
            label: 'Your full name',
            required: true,
            identity: true,
            classification: 'personal',
            maxCharacters: 100,
          },
          {
            id: 'f_declrole',
            type: 'short_text',
            label: 'Your role',
            required: true,
            classification: 'internal',
            maxCharacters: 100,
          },
          {
            id: 'f_heard',
            type: 'dropdown',
            label: 'How did you hear about the fund?',
            classification: 'internal',
            audiences: staffOnly,
            options: options([
              ['website', 'Our website'],
              ['newsletter', 'Our newsletter'],
              ['event', 'An event or workshop'],
              ['funder', 'Another funder'],
              ['council', 'The council or a local service'],
              ['social', 'Social media'],
              ['word', 'Word of mouth'],
            ]),
          },
        ],
      },
    ],
  };
}
