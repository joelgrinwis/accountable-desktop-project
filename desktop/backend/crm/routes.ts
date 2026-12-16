import { ok, type Router } from "../http.js";
import { dashboardRoutes } from "./dashboard.js";
import { recordRoutes } from "./records.js";
import { writeRoutes } from "./writes.js";
import { ACTIVITY_TYPES, CONTACT_STATUSES, STAGE_NAMES, STAGES, USUAL_PROBABILITY, isOpen } from "./rules.js";

export function crmRoutes(router: Router): void {
  router.get("/api/meta", () =>
    ok({
      stages: STAGES.map((stage) => ({
        key: stage,
        name: STAGE_NAMES[stage],
        probability: USUAL_PROBABILITY[stage],
        open: isOpen(stage),
      })),
      statuses: CONTACT_STATUSES,
      activity_types: ACTIVITY_TYPES,
    }),
  );
  recordRoutes(router);
  writeRoutes(router);
  dashboardRoutes(router);
}
