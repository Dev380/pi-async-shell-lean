import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Always-on context cost of this package against the runtime it wraps: tool
 * definitions, their system-prompt snippets and guidelines, and anything a
 * `before_agent_start` handler adds. Each variant runs in its own Pi process
 * with an empty workspace and agent directory, and a no-extension run is
 * subtracted so only the extension's own cost is reported. Tokens are estimated
 * as ceil(characters / 4).
 *
 * Neither extension registers its tools deferred, so one configuration
 * describes what the model reads on every request.
 */

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(scriptDir);
const workerPath = path.join(scriptDir, "measure-worker.mjs");
const resultsPath = path.join(root, "benchmark.json");
const check = process.argv[2] === "--check";

type RunResult = { code: number; stdout: string; stderr: string };
type Measurement = {
  piVersion: string;
  activeToolNames: string[];
  tools: { name: string; tokens: number }[];
  totalTokens: number;
};
type Variant = { id: string; extensionPath?: string };
type Configuration = { activeToolNames: string[]; tools: { name: string; tokens: number }[]; tokens: number };

function run(command: string, args: string[], cwd?: string, env?: NodeJS.ProcessEnv): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/** Pi's own module, so the measurement uses the version the user runs. */
async function resolvePiModule(): Promise<string> {
  const override = process.env.PI_CODING_AGENT_MODULE;
  if (override) return path.resolve(override);
  const local = path.join(root, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "index.js");
  if (existsSync(local)) return local;
  const globalRoot = await run("npm", ["root", "-g"]);
  if (globalRoot.code === 0) {
    const candidate = path.join(globalRoot.stdout.trim(), "@earendil-works", "pi-coding-agent", "dist", "index.js");
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("Pi module not found; set PI_CODING_AGENT_MODULE to .../pi-coding-agent/dist/index.js");
}

async function measure({ id, extensionPath }: Variant, piModule: string): Promise<Measurement> {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), `async-shell-lean-${id}-`));
  const cwd = path.join(tempRoot, "cwd");
  const agentDir = path.join(tempRoot, "agent");
  try {
    await mkdir(cwd, { recursive: true });
    await mkdir(agentDir, { recursive: true });
    await writeFile(path.join(cwd, "package.json"), '{"name":"measure","type":"module"}\n', "utf8");
    // The extension's dependencies come from this repo; Pi's come from its own root.
    await symlink(path.join(root, "node_modules"), path.join(cwd, "node_modules"), "dir");
    const resultPath = path.join(tempRoot, "result.json");
    const inputPath = path.join(tempRoot, "input.json");
    const input = {
      extensionPath,
      piModule,
      cwd,
      agentDir,
      resultPath,
      withToolSearch: false,
      loadSubagentTools: false,
    };
    await writeFile(inputPath, `${JSON.stringify(input, null, 2)}\n`, "utf8");
    const result = await run(process.execPath, [workerPath, inputPath], cwd, {
      ...process.env,
      // The runtime renders the resolved shell into shell_start's description.
      // Pin it so the measurement does not depend on the host's /bin/bash.
      PI_ASYNC_SHELL: "/bin/bash",
    });
    if (result.code !== 0) throw new Error(`${id}: measurement failed\n${result.stderr || result.stdout}`);
    return JSON.parse(await readFile(resultPath, "utf8")) as Measurement;
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

const piModule = await resolvePiModule();
const variants: Variant[] = [
  { id: "baseline", extensionPath: undefined },
  { id: "lean", extensionPath: path.join(root, "index.ts") },
  {
    id: "upstream",
    extensionPath: path.join(root, "node_modules", "pi-async-shell", "src", "extension.ts"),
  },
];

/** What a variant adds over the baseline: its own tools plus its prompt additions. */
function ownCost(measured: Measurement, baseline: Measurement): Configuration {
  const names = measured.activeToolNames.filter((name) => !baseline.activeToolNames.includes(name));
  const tokens = measured.tools
    .filter((tool) => names.includes(tool.name))
    .reduce((sum, tool) => sum + tool.tokens, 0);
  return { activeToolNames: names, tools: measured.tools.filter((tool) => names.includes(tool.name)), tokens };
}

const measured: Record<string, Measurement> = {};
for (const variant of variants) measured[variant.id] = await measure(variant, piModule);
const baseline = measured.baseline;
const costs: Record<string, Configuration> = {};
for (const variant of variants.slice(1)) costs[variant.id] = ownCost(measured[variant.id], baseline);

const piVersions = new Set(Object.values(measured).map((run) => run.piVersion));
if (piVersions.size !== 1) throw new Error(`Pi version changed between runs: ${[...piVersions].join(", ")}`);
if (baseline.totalTokens !== 0) throw new Error(`Expected 0 baseline tokens, got ${baseline.totalTokens}`);
if (costs.upstream.tools.length === 0) throw new Error("Upstream registered no tools");

const upstreamTokens = costs.upstream.tokens;
const leanTokens = costs.lean.tokens;
const saved = upstreamTokens - leanTokens;
const next = {
  schemaVersion: 1,
  estimator: "fixed character proxy: ceil(characters / 4)",
  piVersion: [...piVersions][0],
  method:
    "One Pi process per variant, empty cwd, HOME and agent dir, no auth, no skills, no context files, with a no-extension run subtracted. Counts every active tool's name, description and schema, its system-prompt snippet, and its guidelines, plus anything before_agent_start adds. Built-in tools, slash commands and runtime UI are excluded. PI_ASYNC_SHELL is pinned so the runtime's rendered shell policy does not depend on the host.",
  note: "Both extensions register their tools as active, non-deferred tools, so this is what the model reads on every request.",
  upstream: { tokens: upstreamTokens, tools: costs.upstream.tools },
  lean: { tokens: leanTokens, tools: costs.lean.tools },
  savedTokens: saved,
  savedPercent: Number(((saved / upstreamTokens) * 100).toFixed(1)),
};
const serialized = `${JSON.stringify(next, null, 2)}\n`;

console.log(`Pi ${next.piVersion}`);
console.log(`  upstream ${upstreamTokens} tokens, ${costs.upstream.tools.length} tools`);
for (const tool of costs.upstream.tools) console.log(`    ${tool.name}: ${tool.tokens}`);
console.log(`  lean     ${leanTokens} tokens, ${costs.lean.tools.length} tools`);
for (const tool of costs.lean.tools) console.log(`    ${tool.name}: ${tool.tokens}`);
console.log(`  saved    ${saved} tokens (${next.savedPercent}%)`);

if (check) {
  const previous = await readFile(resultsPath, "utf8").catch(() => undefined);
  if (previous === undefined) {
    console.error("\nbenchmark.json is missing; run `npm run benchmark`.");
    process.exitCode = 1;
  } else if (previous !== serialized) {
    console.error("\nbenchmark.json is stale; run `npm run benchmark` and commit the result.");
    process.exitCode = 1;
  } else {
    console.log("\nbenchmark.json is up to date.");
  }
} else {
  await writeFile(resultsPath, serialized, "utf8");
  console.log(`\nWrote ${path.relative(root, resultsPath)}.`);
}