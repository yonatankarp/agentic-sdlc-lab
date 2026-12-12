import type { FeatureFactory } from "../../core/feature.ts";
import { type IntentForm, loadForms } from "./intent.ts";
import { resolveRepo, type RepoSettings } from "./repos.ts";

/** What other features may ask the tickets feature: the intent forms a repo offers (the dialog's list). */
export const ticketForms = (repos: RepoSettings): FeatureFactory => () => ({
  name: "tickets",
  api: { forms: (repo: string): IntentForm[] => loadForms(resolveRepo(repo, repos)).forms },
});
