import type { Feature } from "../http.ts";
import { EFFORTS, TIERS, type ModelSettings } from "../models.ts";
import { COLUMNS, STATUSES } from "../statuses.ts";

/** What the page needs to draw the board and the new-ticket form: statuses and their columns, tiers and efforts. */
export function settings(models: ModelSettings): Feature {
  return {
    routes: [
      { method: "GET", path: "/api/statuses", handle: () => ({ columns: COLUMNS, statuses: STATUSES }) },
      { method: "GET", path: "/api/models", handle: () => ({ tiers: TIERS, efforts: EFFORTS, defaults: models.defaults }) },
    ],
  };
}
