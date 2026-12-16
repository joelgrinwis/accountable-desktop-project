import { describe, expect, it } from "vitest";

import { emptyApp, fieldsOf } from "../area-testing.js";
import { ORGS } from "./testing.js";

// A website that could run something is never kept (the security checks of the CRM's records).
describe("websites", () => {
  it("test_a_javascript_website_is_refused", async () => {
    const t = emptyApp();
    const reply = await t.post(ORGS, { name: "Acme", website: "javascript:alert(1)" });
    expect((fieldsOf(reply) as Record<string, string>).website).toBeTruthy();
  });

  for (const website of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "  javascript:alert(1)",
    "vbscript:msgbox(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "mailto:sam@example.com",
  ]) {
    it(`test_a_website_that_could_run_something_is_refused_when_adding_and_editing[${website}]`, async () => {
      const t = emptyApp();
      expect((await t.post(ORGS, { name: "Acme", website })).status).toBe(422);
      const organization = t.make.organization();
      expect((await t.patch(`${ORGS}/${organization}`, { website })).status).toBe(422);
    });
  }

  for (const website of [
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "//evil.example",
    "\u0001javascript:alert(1)",
  ]) {
    it(`test_a_website_with_hidden_characters_can_only_end_up_as_a_web_address[${JSON.stringify(website)}]`, async () => {
      const t = emptyApp();
      const reply = await t.post(ORGS, { name: "Acme", website });
      expect(reply.status === 422 || /^https?:\/\//.test(String(reply.body.website))).toBe(true);
    });
  }
});
