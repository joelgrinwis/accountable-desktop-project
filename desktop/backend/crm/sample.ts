import { USER } from "../app.js";
import type { Database } from "../database.js";
import { addDays, addMonths, moment, parseDay } from "../dates.js";
import type { Clock } from "../http.js";
import { addDeal, changeStage, OPEN_STAGES, type Stage } from "./rules.js";
import {
  CALLS,
  CLOSED_CLIENTS,
  CLOSED_NAMES,
  EMAILS,
  FOLLOW_UPS,
  LOSSES,
  MAIN_CONTACTS,
  NOTES,
  OPEN_DEALS,
  ORGANIZATIONS,
  OTHER_CONTACTS,
  OTHER_FIRST_NAMES,
  OTHER_JOB_TITLES,
  OTHER_LAST_NAMES,
  OTHER_STATUSES,
  WINS,
} from "./sampleData.js";

const ACTIVITIES_PER_DEAL = 3;
const CONTACTS_WITH_ACTIVITY = 44;

type Walk = {
  name: string;
  organization: string;
  contact: string;
  value: number;
  closeDate: string;
  stages: Stage[];
  lastStep: string;
};

const daysBetween = (from: string, to: string) =>
  Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);
const pathTo = (stage: string): Stage[] => OPEN_STAGES.slice(0, OPEN_STAGES.indexOf(stage as Stage) + 1);

function openWalks(today: string): Walk[] {
  const walks: Walk[] = [];
  for (const [stage, rows] of Object.entries(OPEN_DEALS)) {
    // Added bottom of the column first, because each goes in at the top.
    [...rows].reverse().forEach(([name, organization, contact, value, due], number) => {
      const closeDate = typeof due === "number" ? addDays(today, -due) : addMonths(today, due[0], due[1]);
      walks.push({
        name,
        organization,
        contact,
        value,
        closeDate,
        stages: pathTo(stage),
        lastStep: addDays(today, -(1 + number)),
      });
    });
  }
  return walks;
}

function wonWalks(today: string): Walk[] {
  const walks: Walk[] = [];
  WINS.forEach((values, monthIndex) => {
    const monthsBack = WINS.length - 1 - monthIndex;
    [...values.entries()].reverse().forEach(([number, value]) => {
      const closeDate =
        monthsBack === 0
          ? `${today.slice(0, 8)}${String(Math.max(1, Number(today.slice(8)) - 1 - number * 5)).padStart(2, "0")}`
          : addMonths(today, -monthsBack, 28 - number * 5);
      const [organization, contact] = CLOSED_CLIENTS[(monthIndex * 3 + number) % CLOSED_CLIENTS.length]!;
      const name = CLOSED_NAMES[(monthIndex + number * 2) % CLOSED_NAMES.length]!;
      walks.push({
        name,
        organization,
        contact,
        value,
        closeDate,
        stages: [...OPEN_STAGES, "won"],
        lastStep: closeDate,
      });
    });
  });
  return walks;
}

function lostWalks(today: string): Walk[] {
  return [...LOSSES.entries()].reverse().map(([number, [value, monthsBack, day, reached]]) => {
    const closeDate = [addMonths(today, -monthsBack, day), today].sort()[0]!;
    const [organization, contact] = CLOSED_CLIENTS[(number * 2 + 5) % CLOSED_CLIENTS.length]!;
    const name = CLOSED_NAMES[(number * 3 + 1) % CLOSED_NAMES.length]!;
    return { name, organization, contact, value, closeDate, stages: [...pathTo(reached), "lost"], lastStep: closeDate };
  });
}

/** One in every few records was last changed some days after it was added, so changed records are in the sample. */
function changedAt(number: number, today: string, every: number): string | null {
  if (number % every !== 1) return null;
  return moment(addDays(today, -(3 + ((number * 7) % 90))), number);
}

function addOrganizations(database: Database, today: string, start: string): Map<string, number> {
  const insert = database.prepare(
    `INSERT INTO organizations (name, website, industry, notes, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const ids = new Map<string, number>();
  ORGANIZATIONS.forEach(([name, slug, industry, notes], number) => {
    const updated = changedAt(number, today, 3) ?? start;
    ids.set(
      name,
      Number(
        insert.run(name, `https://www.${slug}.example`, industry, notes, start, updated, USER.id, USER.id)
          .lastInsertRowid,
      ),
    );
  });
  return ids;
}

function people(): (readonly [string, string, string, string])[] {
  const others = Array.from({ length: OTHER_CONTACTS }, (_, number) => {
    const first = OTHER_FIRST_NAMES[number % OTHER_FIRST_NAMES.length]!;
    const last = OTHER_LAST_NAMES[(number * 7) % OTHER_LAST_NAMES.length]!;
    return [
      `${first} ${last}`,
      ORGANIZATIONS[number % ORGANIZATIONS.length]![0],
      OTHER_JOB_TITLES[number % OTHER_JOB_TITLES.length]!,
      OTHER_STATUSES[number % OTHER_STATUSES.length]!,
    ] as const;
  });
  return [...MAIN_CONTACTS, ...others];
}

function addContacts(database: Database, today: string, start: string, orgIds: Map<string, number>) {
  const insert = database.prepare(
    `INSERT INTO contacts (name, email, phone, job_title, organization_id, status, created_at, updated_at, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const slugs = new Map<string, string>(ORGANIZATIONS.map(([name, slug]) => [name, slug]));
  const contactIds = new Map<string, number>();
  const all: number[] = [];
  people().forEach(([name, organization, jobTitle, status], number) => {
    const address = name.toLowerCase().replaceAll(" ", ".").replaceAll("á", "a").replaceAll("é", "e");
    const phone = `(212) 555-01${String(number % 100).padStart(2, "0")}`;
    const updated = changedAt(number, today, 4) ?? start;
    const id = Number(
      insert.run(
        name,
        `${address}@${slugs.get(organization)}.example`,
        phone,
        jobTitle,
        orgIds.get(organization)!,
        status,
        start,
        updated,
        USER.id,
        USER.id,
      ).lastInsertRowid,
    );
    contactIds.set(name, id);
    all.push(id);
  });
  return { contactIds, all };
}

/** Adds a deal at New and moves it through each stage to where it ends up. */
function walkDeal(
  database: Database,
  walk: Walk,
  number: number,
  orgIds: Map<string, number>,
  contactIds: Map<string, number>,
) {
  const gap = 6 + (number % 5);
  const steps = walk.stages.length - 1;
  const firstDay = addDays(walk.lastStep, -gap * steps);
  const dealId = addDeal(
    database,
    {
      name: walk.name,
      organizationId: orgIds.get(walk.organization)!,
      mainContactId: contactIds.get(walk.contact)!,
      stage: "new",
      value: walk.value,
      closeDate: walk.closeDate,
    },
    firstDay,
    moment(firstDay, number),
  );
  walk.stages.slice(1).forEach((stage, index) => {
    const step = index + 1;
    const day = addDays(walk.lastStep, -gap * (steps - step));
    changeStage(database, dealId, stage, { today: day, now: moment(day, number + step) });
  });
  return { dealId, firstDay };
}

type ActivityRow = {
  type: string;
  dealId: number | null;
  contactId: number | null;
  description: string;
  occurredAt: string;
  followUpDate: string | null;
  followUpDone: boolean;
};

function activity(number: number): [string, string] {
  const kind = (["call", "email", "note"] as const)[number % 3]!;
  const texts = { call: CALLS, email: EMAILS, note: NOTES }[kind];
  return [kind, texts[Math.floor(number / 3) % texts.length]!];
}

/** A done follow-up was ticked the day it was due, or yesterday if that's still ahead, after it was logged. */
function lastChange(row: ActivityRow, number: number, today: string): string {
  if (!row.followUpDone) return row.occurredAt;
  const tickedOn = [row.followUpDate!, addDays(today, -1)].sort()[0]!;
  const ticked = moment(tickedOn, number + 1);
  return ticked <= row.occurredAt ? row.occurredAt : ticked;
}

function insertActivities(database: Database, rows: ActivityRow[], today: string): void {
  const insert = database.prepare(
    `INSERT INTO activities (type, contact_id, deal_id, description, occurred_at, follow_up_date, follow_up_done,
       created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach((row, number) => {
    insert.run(
      row.type,
      row.contactId,
      row.dealId,
      row.description,
      row.occurredAt,
      row.followUpDate,
      row.followUpDone ? 1 : 0,
      row.occurredAt,
      lastChange(row, number, today),
      USER.id,
      USER.id,
    );
  });
}

export function fillCrmSample(database: Database, clock: Clock): void {
  const today = clock.today();
  const start = moment(addDays(today, -400), 1);
  const orgIds = addOrganizations(database, today, start);
  const { contactIds, all } = addContacts(database, today, start, orgIds);

  const openDealIds = new Map<string, number>();
  const rows: ActivityRow[] = [];
  let number = 0;
  [...openWalks(today), ...wonWalks(today), ...lostWalks(today)].forEach((walk, dealNumber) => {
    const { dealId, firstDay } = walkDeal(database, walk, dealNumber, orgIds, contactIds);
    if ((OPEN_STAGES as readonly string[]).includes(walk.stages.at(-1)!)) openDealIds.set(walk.name, dealId);
    const span = Math.max(daysBetween(firstDay, walk.lastStep), ACTIVITIES_PER_DEAL);
    for (let step = 0; step < ACTIVITIES_PER_DEAL; step++) {
      const [type, description] = activity(number);
      const day = [addDays(firstDay, Math.floor((span * step) / ACTIVITIES_PER_DEAL)), addDays(today, -1)].sort()[0]!;
      rows.push({
        type,
        dealId,
        contactId: null,
        description,
        occurredAt: moment(day, number),
        followUpDate: number % 9 === 0 ? addDays(day, 3) : null,
        followUpDone: number % 9 === 0,
      });
      number++;
    }
  });

  for (const contactId of all.slice(0, CONTACTS_WITH_ACTIVITY)) {
    const [type, description] = activity(number);
    const day = addDays(today, -(1 + ((number * 7) % 180)));
    rows.push({
      type,
      dealId: null,
      contactId,
      description,
      occurredAt: moment(day, number),
      followUpDate: null,
      followUpDone: false,
    });
    number++;
  }

  for (const [description, about, days, loggedBefore] of FOLLOW_UPS) {
    const due = addDays(today, days);
    const day = [addDays(due, -loggedBefore), addDays(today, -1)].sort()[0]!;
    const [type] = activity(number);
    rows.push({
      type,
      dealId: openDealIds.get(about) ?? null,
      contactId: contactIds.get(about) ?? null,
      description,
      occurredAt: moment(day, number),
      followUpDate: due,
      followUpDone: false,
    });
    number++;
  }
  insertActivities(database, rows, today);
}
