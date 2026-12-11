// What the modules share. One object: a module can't reassign another module's exported variable, only change
// an object's fields.
export const state = {
  tickets: new Map(),
  /** From GET /api/statuses: the board's columns, and what each status allows (statuses.ts on the server). */
  columns: [],
  statuses: {},
  /** The phases, in order (from GET /api/models): the model pickers and the steps on a card. */
  phases: [],
  selectedId: null,
  /** The selected ticket's GET /api/tickets/:id answer: ticket, items, and what features add (github, timeline…). */
  detail: null,
  items: [],
  live: null, // { kind, text } streaming text for the selected ticket
};

export const status = (t) => state.statuses[t.status] ?? {};
