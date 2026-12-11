import { or, readJson, reply, type Routes, text } from "../../core/http.ts";
import { loadForms } from "./intent.ts";
import { cloneGitHub, listRepos, resolveRepo, type RepoSettings } from "./repos.ts";

/** The repos you can pick, adding one from GitHub, and each repo's intent forms (a repo can bring its own). */
export function repoPicker(repos: RepoSettings, targetRepo: string | null): Routes {
  return {
    routes: [
      { method: "GET", path: "/api/repos", handle: () => ({ repos: listRepos(repos), selected: targetRepo, roots: repos.roots }) },
      {
        method: "POST",
        path: "/api/repos",
        handle: async ({ req }) => {
          const github = text((await readJson(req)).github, "github", 300);
          const dir = await or(400, () => cloneGitHub(github, repos));
          return reply(201, listRepos(repos).find((r) => r.path === dir));
        },
      },
      {
        method: "GET",
        path: "/api/intent-forms",
        handle: async ({ url }) => loadForms(await or(400, () => resolveRepo(url.searchParams.get("repo"), repos))),
      },
    ],
  };
}
