import type { Routes } from "../http.ts";
import { EFFORTS, TIERS, type ModelSettings } from "../models.ts";
import { COLUMNS, type StatusInfo } from "../statuses.ts";

/** What the page needs to draw the board and the new-ticket form: statuses and their columns, tiers and efforts. */
export function settings(models: ModelSettings, statuses: Record<string, StatusInfo>): Routes {
  return {
    routes: [
      { method: "GET", path: "/api/statuses", handle: () => ({ columns: COLUMNS, statuses }) },
      { method: "GET", path: "/api/models", handle: () => ({ tiers: TIERS, efforts: EFFORTS, defaults: models.defaults }) },
    ],
  };
}
