// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Everything in a share, section by section: what an approver checks before
// it goes, and what a funder reads afterwards.

import { Panel } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { ProfileSection, SharedContent, SharedPerson } from '../contracts/index.ts';
import { FiguresTable } from './Figures.tsx';
import { BankList, ContactList, DetailsList, ExtraList, PeopleTable } from './SharedParts.tsx';
import { sectionWords } from './words.ts';

export function SharedProfile<Row extends SharedPerson>({
  content,
  people,
  sections,
  personColumn,
}: {
  content: SharedContent;
  people: readonly Row[];
  sections: readonly ProfileSection[];
  personColumn?: Column<Row>;
}) {
  return (
    <>
      {content.details !== null && (
        <Panel title={sectionWords.details}>
          <DetailsList name={content.name} details={content.details} />
        </Panel>
      )}
      {content.contact !== null && (
        <Panel title={sectionWords.contact}>
          <ContactList contact={content.contact} />
        </Panel>
      )}
      {sections.includes('people') && (
        <Panel title={sectionWords.people}>
          <PeopleTable
            people={people}
            {...(personColumn === undefined ? {} : { extra: personColumn })}
          />
        </Panel>
      )}
      {content.figures !== null && (
        <Panel title={sectionWords.figures}>
          {content.figures.length === 0 ? (
            <p className="text-body text-muted">No figures are listed.</p>
          ) : (
            <FiguresTable years={content.figures} />
          )}
        </Panel>
      )}
      {content.bank !== null && (
        <Panel title={sectionWords.bank}>
          <BankList bank={content.bank} />
        </Panel>
      )}
      {content.extraDetails !== null && (
        <Panel title={sectionWords.extra_details}>
          <ExtraList extra={content.extraDetails} />
        </Panel>
      )}
    </>
  );
}
