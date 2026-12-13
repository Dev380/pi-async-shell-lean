# Maintenance

This package wraps `pi-async-shell` instead of forking it. Upgrading means checking the
surfaces it depends on; everything else is upstream's business.

## Pinned pieces

- `pi-async-shell` is pinned in `package.json` to a commit on the `Dev380` fork rather than
  to a release. Every release, `0.2.8` through `0.3.0`, cannot run from an installed
  package at all: the supervisors are plain `.mjs` files started with a bare `node`, and
  they import `identity.ts` (`0.3.0` also `records.ts` through `supervisor-control.mjs`).
  Node refuses to strip types under `node_modules`, so the supervisor dies on that import
  and the execution reads `running` with an empty log forever. It only works from a source
  checkout, which is where upstream's tests run.

  The pin is the branch `fix/supervisor-typescript-imports-main`, which is upstream
  `v0.3.0` plus the fix: the supervisors import only `node:` and `.mjs` modules, the record
  primitives live in `supervisor-io.mjs` with a shipped `.d.mts` declaration, `pid.json` is
  written by the spawning side, an execution whose supervisor exits without sealing an
  outcome fails instead of hanging, and the supervisor's own stderr is kept in
  `supervisor.log`. A `v0.2.8`-based branch, `fix/supervisor-typescript-imports`, carries
  the same fix for anyone who cannot move to `0.3.0`.

  Return the pin to a release once upstream ships this. `node scripts/repro-node-modules.mjs`
  in the fork reproduces the original failure against any affected version in one command.
- The facade imports the runtime through `pi-async-shell/src/extension.ts`.
- The types in `index.ts` are the runtime's own `ToolDefinition`s, captured at registration.

## What to re-check on an upstream bump

1. **Tool names.** `OPERATION_TOOLS` maps each op to `shell_start`, `shell_await`,
   `shell_read`, `shell_promote`, `shell_send`, `shell_cancel` and `shell_status`. Renaming
   or adding a tool means updating the map, the ops in `op=help`, and the tests.
2. **Event names.** `runtimeEvent` translates a facade call back to `shell_*` for the
   friction observer's `tool_call` and `tool_result` handlers. If the observer changes the
   fields it reads, extend the advanced-bag merge in `advancedFields`.
3. **Output schemas.** The facade declares the union of the runtime tools' `outputSchema`s so
   codemode still receives a structured handle. A new operation with a different schema is
   picked up automatically.
4. **Guidelines.** `op=help` prints the runtime's guidelines, so a new or reworded guideline
   needs no facade change. The short facade guidelines are deliberately not copied from
   upstream; re-read them when upstream behaviour changes.
5. **Benchmark.** `npm run benchmark` rewrites `benchmark.json`; `benchmark:check` fails when
   the committed numbers are stale. Update the README table at the same time.

## Adding an operation

Add the op to `OPERATION_TOOLS`, route it in `targetParams`, mention it in the inference
rules only if its shape is unambiguous, and extend `tests/facade.test.mjs`.