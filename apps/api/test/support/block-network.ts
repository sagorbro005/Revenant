// Preloaded by `npm test` for the API workspace. Routine tests must never reach the real network.
// Tests that exercise the real FetchTransport pass their own fetch stub, so they are unaffected.
// Live checks are separate, manual commands and are never part of `npm test`.

globalThis.fetch = (() => {
  throw new Error('Network access is blocked in routine tests. Use a recorded or synthetic transport.');
}) as typeof fetch;
