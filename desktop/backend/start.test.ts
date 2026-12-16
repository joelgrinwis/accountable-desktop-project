import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { answerApi } from "../api.js";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { openDatabase } from "./database.js";
import { startBackend, SYSTEM_CLOCK } from "./start.js";

const clock = { today: () => "2026-10-31", now: () => new Date("2026-10-31T15:00:00Z") };
const folders: string[] = [];

function dataFile(): string {
  const folder = mkdtempSync(path.join(tmpdir(), "accountable-"));
  folders.push(folder);
  return path.join(folder, "nested", "accountable.db");
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("starting the backend", () => {
  it("fills a new data file with the sample data, and keeps what is there on the next start", async () => {
    const file = dataFile();
    const first = startBackend(file, clock);
    await first.app.request("POST", "/api/organizations", { name: "Mine" });
    first.database.close();

    const second = startBackend(file, clock);
    const organizations = (await second.app.request("GET", "/api/organizations")).body as { name: string }[];
    expect(organizations.map((each) => each.name)).toContain("Mine");
    expect(organizations).toHaveLength(31);
  });

  it("answers the frontend's requests as JSON, with no body for a delete", async () => {
    const { app } = startBackend(":memory:", clock);
    const me = await answerApi(app, new Request("app://accountable/api/me"));
    expect(await me.json()).toMatchObject({ name: "Joel Grinwis", initials: "JG" });
    const made = await answerApi(
      app,
      new Request("app://accountable/api/organizations", { method: "POST", body: JSON.stringify({ name: "New" }) }),
    );
    const { id } = (await made.json()) as { id: number };
    const gone = await answerApi(app, new Request(`app://accountable/api/organizations/${id}`, { method: "DELETE" }));
    expect([gone.status, await gone.text()]).toEqual([204, ""]);
  });

  it("answers a body that isn't JSON with a message beside the body", async () => {
    const { app } = startBackend(":memory:", clock);
    const reply = await answerApi(
      app,
      new Request("app://accountable/api/organizations", { method: "POST", body: "{" }),
    );
    expect(reply.status).toBe(422);
  });

  it("test_a_non_json_body_is_refused", async () => {
    const { app } = startBackend(":memory:", clock);
    const reply = await answerApi(
      app,
      new Request("app://accountable/api/organizations", { method: "POST", body: "not json" }),
    );
    expect([reply.status, await reply.json()]).toEqual([
      422,
      { detail: "Check the form.", fields: { body: "Check this field" } },
    ]);
  });

  it("test_a_form_post_is_refused", async () => {
    // The Python server answered 415 to a form; here a body that isn't JSON is refused as a record that isn't one.
    const { app } = startBackend(":memory:", clock);
    const reply = await answerApi(
      app,
      new Request("app://accountable/api/organizations", {
        method: "POST",
        body: "name=Planted",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
    );
    expect(reply.status).toBe(422);
    const found = (await app.request("GET", "/api/organizations")).body as { name: string }[];
    expect(found.map((each) => each.name)).not.toContain("Planted");
  });

  const organizations = (file: string) => {
    const database = openDatabase(file);
    const { n } = database.prepare("SELECT COUNT(*) AS n FROM organizations").get() as { n: number };
    database.close();
    return n;
  };

  it("test_a_new_database_fills_itself", () => {
    const file = dataFile();
    startBackend(file, clock).database.close();
    expect(existsSync(file)).toBe(true);
    expect(organizations(file)).toBe(30);
  });

  it("test_an_existing_database_is_not_filled", () => {
    const file = dataFile();
    startBackend(file, clock).database.close();
    const again = startBackend(file, clock);
    again.database.exec("PRAGMA foreign_keys = OFF; DELETE FROM organizations WHERE id > 1; PRAGMA foreign_keys = ON");
    again.database.close();
    startBackend(file, clock).database.close();
    expect(organizations(file)).toBe(1);
  });

  it("test_an_emptied_database_stays_empty_after_a_restart", () => {
    const file = dataFile();
    const first = startBackend(file, clock);
    first.database.exec("PRAGMA foreign_keys = OFF; DELETE FROM organizations; PRAGMA foreign_keys = ON");
    first.database.close();
    startBackend(file, clock).database.close();
    expect(organizations(file)).toBe(0);
  });

  it("test_an_interrupted_first_start_leaves_no_half_built_file", () => {
    const file = dataFile();
    const failing = {
      today: clock.today,
      now: () => {
        throw new Error("stopped partway");
      },
    };
    expect(() => startBackend(file, failing)).toThrow("stopped partway");
    expect(existsSync(file)).toBe(false);
    expect(readdirSync(path.dirname(file))).toEqual([]);

    startBackend(file, clock).database.close();
    expect(organizations(file)).toBe(30);
  });

  it("test_a_leftover_building_file_is_replaced", () => {
    const file = dataFile();
    mkdirSync(path.dirname(file), { recursive: true });
    const leftover = path.join(path.dirname(file), "accountable.building.db");
    writeFileSync(leftover, "half a database");

    startBackend(file, clock).database.close();

    expect(existsSync(leftover)).toBe(false);
    expect(organizations(file)).toBe(30);
  });

  it("test_data_survives_a_restart", () => {
    const file = dataFile();
    const first = startBackend(file, clock);
    first.database.exec("DELETE FROM activities");
    first.database
      .prepare("INSERT INTO contacts (name, status, created_at, updated_at) VALUES ('Sam Carter', 'lead', 'x', 'x')")
      .run();
    const before = (first.database.prepare("SELECT COUNT(*) AS n FROM contacts").get() as { n: number }).n;
    first.database.close();

    const second = startBackend(file, clock);
    expect((second.database.prepare("SELECT COUNT(*) AS n FROM contacts").get() as { n: number }).n).toBe(before);
    second.database.close();
  });

  // Today is the day on the computer, in its own time zone.
  const zone = (name: string | undefined) => {
    if (name === undefined) delete process.env.TZ;
    else process.env.TZ = name;
    return SYSTEM_CLOCK.today();
  };
  const days = (from: string, to: string) =>
    (Date.parse(`${from}T00:00:00Z`) - Date.parse(`${to}T00:00:00Z`)) / 86_400_000;

  it("test_today_follows_the_time_zone_setting", () => {
    // 25 hours apart, so at any moment the first is a day or two ahead of the second.
    try {
      const ahead = zone("Pacific/Kiritimati");
      const behind = zone("Pacific/Pago_Pago");
      expect(days(ahead, behind)).toBeGreaterThanOrEqual(1);
      expect(days(ahead, behind)).toBeLessThanOrEqual(2);
    } finally {
      process.env.TZ = "UTC";
    }
  });

  it("test_today_reads_a_zone_written_with_a_leading_colon", () => {
    try {
      const written = zone(":Pacific/Kiritimati");
      const named = zone("Pacific/Kiritimati");
      expect(written).toBe(named);
    } finally {
      process.env.TZ = "UTC";
    }
  });

  for (const name of [undefined, "", "Not/A_Zone", "EST+5"]) {
    it(`test_without_a_zone_name_today_is_the_computers_date[${name}]`, () => {
      try {
        const today = zone(name);
        const now = new Date();
        const local = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
        expect(today).toBe(local);
      } finally {
        process.env.TZ = "UTC";
      }
    });
  }
});
