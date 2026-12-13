# pi-async-shell-lean

**Full async shell supervision, one compact tool.**

A lean version of [`pi-async-shell`](https://github.com/Zhuocheng-Lang/pi-async-shell) in the
style of [`pi-sessions-lean`](https://github.com/Dev380/pi-sessions-lean) and
[`pi-herdr-agents-lean`](https://github.com/Dev380/pi-herdr-agents-lean): it runs the upstream
runtime as-is and folds its seven routine tools into one `shell` tool with a short schema.

## Install

```bash
pi install npm:pi-async-shell-lean
```

Requires Pi `>=1.1.0` and Node.js `>=22.19.0`. Don't install it alongside `pi-async-shell`, or
the runtime's tools get registered twice.

## Always-on cost

<!-- benchmark:start -->
| Configuration | Upstream `pi-async-shell@0.3.0` | Lean | Saved |
| --- | ---: | ---: | ---: |
| Active tools | 2,009 (7 tools) | 370 (1 tool) | **1,639 (81.6%)** |

Measured on Pi 1.7.0 with `npm run benchmark`, which runs one process per variant with an
empty working directory and home and subtracts a no-extension baseline. It counts every
declared tool's name, description and schema, its system-prompt snippet and its guidelines,
plus anything `before_agent_start` adds. Built-in tools, skills, context files, session
history and slash commands are not counted. Tokens are estimated as `ceil(characters / 4)`,
not billed tokens.
<!-- benchmark:end -->

## The tool

One tool, `shell`, with an `op` field:

| `op` | Does | Upstream tool |
| --- | --- | --- |
| `start` | run a command, return a handle or an inline outcome | `shell_start` |
| `await` | wait for exit, a readiness marker or an output pattern | `shell_await` |
| `read` | page or grep the durable log, or read a PTY view | `shell_read` |
| `promote` | widen a session execution to workspace ownership | `shell_promote` |
| `send` | write text or key chords to a PTY execution | `shell_send` |
| `cancel` | stop handles cleanly or forcefully | `shell_cancel` |
| `status` | inspect one handle or list every handle | `shell_status` |
| `help` | full description, parameters and guidelines for one `op` | — |

Common fields sit in the schema (`op`, `id`, `command`, `text`). Everything rarer — `cwd`,
`scope`, `binding`, `until`, `waitMs`, `mode`, `pattern`, `lineOffset`, `settleMs`, `ladder`
and the rest — travels through `input` as a JSON object or JSON string. `op=help` with
`input` set to an operation returns that operation's complete upstream description, parameter
schema and current guidelines, so nothing is lost — it just is not in the prompt until it is
needed.

```text
shell(op: "start", command: "npm run dev")
shell(op: "await", id: "s1", input: "{\"until\":{\"kind\":\"pattern\",\"regex\":\"Listening on\"}}")
shell(op: "start", command: "pytest -q", input: "{\"scope\":\"workspace\",\"cwd\":\"packages/api\"}")
shell(op: "read", id: "s1", input: "{\"mode\":\"grep\",\"pattern\":\"error|fail\"}")
shell(op: "send", id: "p4", text: "y")
shell(op: "help", input: "start")
```

`id` accepts one handle or a list; `await` and `cancel` take the list, every other operation
takes one. Anchors from other shell tools are renamed rather than rejected: `ids`/`handle`
become `id`, `cmd` becomes `command`, and `stdin`/`message` become `text`. An omitted `op` is
inferred only when it is unambiguous: a command means `start`, text or keys means `send`,
a pattern or line range means `read`, a wait field means `await`, a signal ladder means
`cancel`. A bare handle stays unresolved, since read, status, cancel, send and promote all
take one, so validation reports the missing `op`.

## What still behaves like upstream

- Every operation calls upstream's own `execute`, with the live extension context, signal and
  update callback, so handles, logs, inline settlement, readiness waits, PTY input, workspace
  adoption and completion delivery are unchanged.
- Unsupported platforms are still refused at load, before anything registers.
- `/async-shell` and `/async-shell-feedback` work as upstream. Slash commands are not part of
  the model context.
- The friction observer still sees `shell_start`, `shell_read` and the other names it was
  written for: tool events for the facade are translated back to the runtime's names before
  its handlers run, and the advanced bag is surfaced so its shape detection still sees
  `mode`, `until` and friends. The stored trace, the polling detector and the review card are
  therefore unchanged, and they still never copy commands or output.
- `op=help` rewrites the runtime's own prose to facade operations, so it never tells the model
  to call `shell_send` or `shell_read`.
- The whole result object, including `structuredContent`, is passed through, and the facade
  declares the union of the runtime's output schemas so codemode scripts still receive
  structured handles.

## What the model no longer sees

- Six tool definitions and their per-field prose.
- The runtime's ten prompt guidelines (about 340 tokens). Three short ones remain; the rest
  are printed by `op=help`.
- The upstream `async-shell` skill, which is not shipped: its workflows are reachable through
  `op=help` and the short guidelines. If you relied on the skill for a specific workflow,
  install upstream instead.

## Development

```bash
npm ci
npm run check
```

`npm run benchmark` rewrites `benchmark.json`; `npm run benchmark -- --check` fails when it is
stale, which is how CI keeps the numbers above honest.

## License

MIT. The runtime comes from [`pi-async-shell`](https://github.com/Zhuocheng-Lang/pi-async-shell)
(MPL-2.0).