import { describe, expect, it } from "vitest";

import { emptyApp, NOW } from "./area-testing.js";
import { person } from "./common.js";
import { openDatabase } from "./database.js";
import { addUser } from "./sample.js";
import { USER } from "./user.js";

const ROBIN = "robin@accountable.example";
const everyone = (database: ReturnType<typeof openDatabase>) =>
  database.prepare("SELECT id, name, email FROM users ORDER BY id").all() as {
    id: string;
    name: string;
    email: string;
  }[];

describe("the one user", () => {
  it("test_initials", () => {
    // The Python function worked out the initials of any teammate; the one user's are fixed.
    const letters = USER.name
      .split(/\s+/)
      .map((word) => word[0])
      .join("");
    expect(USER.initials).toBe(letters);
  });

  it("test_the_name_is_the_display_name", () => {
    expect(person("u-1", "Alex Rivera", "alex@accountable.example")?.name).toBe("Alex Rivera");
  });

  for (const name of [null, "", "  "]) {
    it(`test_with_no_display_name_the_name_is_the_email[${JSON.stringify(name)}]`, () => {
      expect(person("u-1", name, ROBIN)?.name).toBe(ROBIN);
    });
  }

  it("test_a_person_in_a_reply_falls_back_to_the_email", () => {
    expect(person("u-1", "Alex Rivera", "alex@accountable.example")).toEqual({ id: "u-1", name: "Alex Rivera" });
    expect(person("u-2", null, ROBIN)).toEqual({ id: "u-2", name: ROBIN });
  });

  it("test_nobody_recorded_is_no_person", () => {
    expect(person(null, null, null)).toBeNull();
  });

  it("test_remember_adds_a_new_person", () => {
    const database = openDatabase(":memory:");
    addUser(database, NOW);
    expect(everyone(database)).toEqual([{ id: USER.id, name: USER.name, email: USER.email }]);
  });

  it("test_remember_writes_nothing_when_nothing_changed", () => {
    const database = openDatabase(":memory:");
    addUser(database, NOW);
    const before = database.prepare("SELECT * FROM users").all();
    addUser(database, new Date("2027-01-01T00:00:00Z"));
    expect(database.prepare("SELECT * FROM users").all()).toEqual(before);
  });

  it("test_remember_never_removes_anyone", () => {
    const database = openDatabase(":memory:");
    addUser(database, NOW);
    const at = "2026-10-31 15:00:00.000000";
    database
      .prepare(
        "INSERT INTO users (id, name, email, created_at, updated_at) VALUES ('u-2', 'Dana', 'dana@x.example', ?, ?)",
      )
      .run(at, at);
    addUser(database, NOW);
    expect(everyone(database).map((row) => row.id)).toEqual([USER.id, "u-2"]);
  });

  it("test_me_gives_the_signed_in_person", async () => {
    const t = emptyApp();
    const reply = await t.get("/api/me");
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ id: USER.id, name: USER.name, email: USER.email, initials: USER.initials });
  });
});
