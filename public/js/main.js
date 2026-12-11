import { loadTickets } from "./board.js";
import { api, report } from "./dom.js";
import { connect } from "./events.js";
import { renderFields, renderPicker } from "./forms.js";
import { loadModels } from "./models.js";
import { loadRepos } from "./repos.js";
import { state } from "./state.js";
// Features that plug into the drawer (item cards, tabs, head actions). Add a feature: one line here.
import "./approvals.js";
import "./checks.js";
import "./ship.js";
import "./debug.js";

// The board's columns and what each status allows come from the server (statuses.ts): one table, not two.
const { columns, statuses } = await api("GET", "/api/statuses").catch((err) => (report(err), { columns: [], statuses: {} }));
Object.assign(state, { columns, statuses });

connect();
await loadModels(); // the phases, before the cards draw their steps
loadTickets().catch(report);
renderPicker();
renderFields();
loadRepos().catch(report);
