import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { answerApi } from "../api.js";
import { startBackend } from "./start.js";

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
});
