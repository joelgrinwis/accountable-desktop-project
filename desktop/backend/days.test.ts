import { describe, expect, it } from "vitest";

import { addDays, daysBetween, isRealDay, lastDayOfMonth, replyTime, storedTime } from "./days.js";

describe("days", () => {
  it("adds days across months and years, and stops at the calendar's ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("9999-12-15", 30)).toBe("9999-12-31");
    expect(addDays("0001-01-10", -30)).toBe("0001-01-01");
  });

  it("counts the days between two", () => {
    expect(daysBetween("2026-10-01", "2026-10-31")).toBe(30);
    expect(daysBetween("2026-10-31", "2026-10-01")).toBe(-30);
  });

  it("tells a real day from one that isn't", () => {
    expect(isRealDay("2028-02-29")).toBe(true);
    expect(isRealDay("2026-02-29")).toBe(false);
    expect(isRealDay("2026-1-1")).toBe(false);
    expect(lastDayOfMonth(2028, 2)).toBe(29);
  });

  it("stores a moment as UTC text and sends it with a Z", () => {
    expect(storedTime(new Date("2026-10-31T15:00:00Z"))).toBe("2026-10-31 15:00:00.000000");
    expect(replyTime("2026-10-31 15:00:00.000000")).toBe("2026-10-31T15:00:00Z");
    expect(replyTime("2026-10-31 15:00:00.250000")).toBe("2026-10-31T15:00:00.250000Z");
  });
});
