// The facade tests are schema-and-routing tests: they never start a process, so
// they passed while the runtime could not execute a single command. This one
// boots the installed runtime the way the extension does and runs a command
// through it.
//
// It is also the only test here that would have caught the packaging bug in
// pi-async-shell 0.2.8 and 0.3.0: their supervisors import a TypeScript module
// and are started with a bare `node`, which cannot strip types under
// `node_modules`. The supervisor died on its first import, so the handle stayed
// `running` with an empty log and `await` never settled.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const registryPath = fileURLToPath(
  new URL("../node_modules/pi-async-shell/src/core/registry.ts", import.meta.url),
);

test("the installed runtime executes a command instead of hanging", async () => {
  const { ShellRegistry } = await jiti.import(registryPath);
  const cwd = mkdtempSync(join(tmpdir(), "pas-lean-runtime-"));
  const registry = new ShellRegistry({
    cwd,
    sessionId: "lean-runtime-test",
    env: { ...process.env, PI_ASYNC_SHELL: "/bin/sh" },
  });
  try {
    const handle = await registry.start({ command: "echo lean-runtime-ok", scope: "session" });
    const awaited = await registry.awaitHandles({ ids: handle.id, waitMs: 5000 });
    assert.equal(awaited.settled, true, "the execution settled instead of reading `running` forever");
    assert.equal(awaited.outcomes[0]?.status, "completed");
    assert.equal((await registry.read({ id: handle.id })).text, "lean-runtime-ok");
  } finally {
    await registry.shutdown("quit");
    rmSync(cwd, { recursive: true, force: true });
  }
});
