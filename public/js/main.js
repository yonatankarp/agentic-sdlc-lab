import { loadTickets } from "./core/board.js";
import { api, report } from "./core/dom.js";
import { connect } from "./core/events.js";
import { renderFields, renderPicker } from "./features/tickets/forms.js";
import { loadModels } from "./core/models.js";
import { loadRepos } from "./features/tickets/repos.js";
import { state } from "./core/state.js";
// Features that plug into the drawer (item cards, tabs, head actions). Add a feature: one line here.
import "./core/requests.js";
import "./features/gates.js";
import "./features/checks.js";
import "./features/review.js";
import "./features/ship.js";
import "./features/issues.js";
import "./features/debug.js";

// The board's columns and what each status allows come from the server (statuses.ts): one table, not two.
const { columns, statuses } = await api("GET", "/api/statuses").catch((err) => (report(err), { columns: [], statuses: {} }));
Object.assign(state, { columns, statuses });

connect();
await loadModels(); // the phases, before the cards draw their steps
loadTickets().catch(report);
renderPicker();
renderFields();
loadRepos().catch(report);
