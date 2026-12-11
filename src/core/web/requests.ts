import { HttpError, readJson, type Routes, text } from "../http.ts";
import type { Answer, Lab } from "../runner.ts";

/** Your answers to the agent's tool requests and questions (a run waits on them: see ask in runner.ts). */
export function requests(lab: Lab): Routes {
  return {
    routes: [
      {
        method: "POST",
        path: /^\/api\/requests\/([\w-]+)$/,
        handle: async ({ req, params: [id] }) => {
          const body = await readJson(req);
          const answers = body.answers && typeof body.answers === "object" ? (body.answers as Record<string, string>) : undefined;
          const answer: Answer = { allow: body.allow === true, answers, message: text(body.message, "message", 2_000, false) };
          if (!lab.answer(id, answer)) throw new HttpError(404, "No pending request with that id");
          return { ok: true };
        },
      },
    ],
  };
}
