#!/usr/bin/env bun
import { parseBuildArgs } from "./scripts/build-args";
import plugin from "bun-plugin-tailwind";
import { existsSync } from "fs";
import { createHash } from "node:crypto";
import { rm, mkdir, copyFile, cp, rename, readdir, readFile, writeFile } from "fs/promises";
import path from "path";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`
Usage: bun run build.ts [options]

  --outdir <path>   Output directory (default: "dist")
  --skip-wasm       Skip WASM compilation (use if the Rust toolchain is not installed)
  --<bun option>    Any Bun.build option (--minify, --sourcemap=linked, --define.X=1, --external=a,b…)
`);
  process.exit(0);
}

// Gate every build entry point, including direct `bun run build.ts` and CI.
const i18nCheck = Bun.spawn([process.execPath, "run", "i18n:check"], { stdout: "inherit", stderr: "inherit" });
if (await i18nCheck.exited !== 0) process.exit(1);

const root = process.cwd();
const WASM_TARGET = "wasm32-unknown-unknown";
/** One target dir for every crate: wasm-bindgen, syn, proc-macro2 and js-sys compile once, not per crate. */
const CARGO_TARGET_DIR = process.env.CARGO_TARGET_DIR || path.join(root, "wasm", ".target-shared");

/**
 * One row per Rust engine. `workspace` is where cargo runs (all share CARGO_TARGET_DIR);
 * `crate` is the package built; `module` names the .wasm and the wasm-bindgen glue.
 * The pkg lands in src/games/<game>/ai/wasm/pkg and is copied next to dist/ai/<game>/<game>.worker.js.
 */
const WASM_ENGINES = [
  { game: "dominorio", workspace: "wasm/dominorio_ai", crate: "dominorio_ai", module: "dominorio_ai" },
  { game: "quelhas", workspace: "wasm/quelhas", crate: "quelhas_wasm", module: "quelhas_wasm" },
  { game: "produto", workspace: "wasm/produto_ai", crate: "produto_ai", module: "produto_ai" },
  { game: "atari-go", workspace: "wasm/atari_go_ai", crate: "atari_go_ai", module: "atari_go_ai" },
  { game: "nex", workspace: "wasm/nex_ai", crate: "nex_ai", module: "nex_ai" },
] as const;
type WasmEngine = (typeof WASM_ENGINES)[number];

/** Plain JS workers without a WASM engine. */
const JS_WORKERS = ["y", "faisca", "gatos-caes"] as const;

const aiDir = (game: string) => path.join(root, "src", "games", game, "ai");
const pkgDir = (game: string) => path.join(aiDir(game), "wasm", "pkg");

async function run(cmd: string[], cwd = root, env?: Record<string, string>): Promise<boolean> {
  const proc = Bun.spawn(cmd, { cwd, stdout: "inherit", stderr: "inherit", env: env && { ...process.env, ...env } });
  return (await proc.exited) === 0;
}

async function output(cmd: string[]): Promise<string | null> {
  try {
    const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
    const text = await new Response(proc.stdout).text();
    return (await proc.exited) === 0 ? text : null;
  } catch {
    return null;
  }
}

/** Checks (and, where possible, installs) the shared toolchain once, before the parallel builds. */
async function ensureWasmToolchain(): Promise<string | null> {
  if (!Bun.which("cargo")) return "Cargo not found. Install Rust toolchain to compile WASM. AI will use fallback.";
  const targets = await output(["rustup", "target", "list", "--installed"]);
  if (!targets?.includes(WASM_TARGET)) {
    console.log(`📦 Installing ${WASM_TARGET} target...`);
    if (!(await run(["rustup", "target", "add", WASM_TARGET]))) return `Failed to install ${WASM_TARGET} target`;
  }
  if (!Bun.which("wasm-bindgen")) {
    console.log("📦 Installing wasm-bindgen-cli...");
    if (!(await run(["cargo", "install", "wasm-bindgen-cli"]))) return "Failed to install wasm-bindgen-cli";
  }
  return null;
}

/** Hash of every input that changes the generated pkg: Rust sources, manifests, lockfile and toolchain. */
async function sourceHash(engine: WasmEngine, toolchain: string): Promise<string> {
  const hash = createHash("sha256").update(JSON.stringify(engine)).update(toolchain);
  const workspace = path.join(root, engine.workspace);
  const files: string[] = [];
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === "target" || entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.(rs|toml)$|^Cargo\.lock$/.test(entry.name)) files.push(full);
    }
  };
  await walk(workspace);
  for (const file of files.sort()) {
    hash.update(path.relative(workspace, file)).update("\0").update(await readFile(file)).update("\0");
  }
  return hash.digest("hex");
}

async function buildWasmEngine(engine: WasmEngine, toolchain: string): Promise<string> {
  const workspace = path.join(root, engine.workspace);
  const outDir = pkgDir(engine.game);
  const bgWasm = path.join(outDir, `${engine.module}_bg.wasm`);
  const stampFile = `${bgWasm}.stamp`;
  if (!existsSync(path.join(workspace, "Cargo.toml"))) throw new Error(`Rust crate not found at ${engine.workspace}/`);

  const stamp = await sourceHash(engine, toolchain);
  if (existsSync(bgWasm) && existsSync(stampFile) && (await readFile(stampFile, "utf8")).trim() === stamp) {
    return `${engine.game} WASM up to date (sources unchanged)`;
  }

  console.log(`🦀 Building ${engine.game} WASM...`);
  // Builds run in parallel; cargo serialises them on the shared target dir's lock.
  if (!(await run(["cargo", "build", "-p", engine.crate, "--release", "--target", WASM_TARGET], workspace, { CARGO_TARGET_DIR }))) {
    throw new Error(`${engine.game}: cargo build failed`);
  }
  const wasmFile = path.join(CARGO_TARGET_DIR, WASM_TARGET, "release", `${engine.module}.wasm`);
  if (!existsSync(wasmFile)) throw new Error(`${engine.game}: WASM file not found after build`);

  await mkdir(outDir, { recursive: true });
  await rm(stampFile, { force: true });
  const bindgen = ["wasm-bindgen", wasmFile, "--out-dir", outDir, "--target", "web", "--omit-default-module-path"];
  if (!(await run(bindgen))) throw new Error(`${engine.game}: wasm-bindgen failed`);
  await writeFile(stampFile, `${stamp}\n`);
  return `${engine.game} WASM built successfully`;
}

async function buildAllWasm(): Promise<void> {
  const problem = await ensureWasmToolchain();
  if (problem) {
    console.log(`⚠️  ${problem}\n   Continuing with TypeScript fallback for AI...\n`);
    return;
  }
  const toolchain = [await output(["rustc", "--version"]), await output(["wasm-bindgen", "--version"])].join("|");
  const results = await Promise.allSettled(WASM_ENGINES.map(engine => buildWasmEngine(engine, toolchain)));
  for (const result of results) {
    if (result.status === "fulfilled") console.log(`✅ ${result.value}`);
    else console.log(`⚠️  ${result.reason instanceof Error ? result.reason.message : String(result.reason)} — continuing with TypeScript fallback for AI...`);
  }
  console.log();
}

// Standalone worker bundle (no splitting) for static hosting.
async function buildWorker(entry: string, outdir: string): Promise<void> {
  const result = await Bun.build({
    entrypoints: [entry], outdir, target: "browser", format: "esm", splitting: false, minify: true, sourcemap: "linked",
  });
  if (!result.success) {
    throw new Error(result.logs?.filter(l => l.level === "error").map(l => l.message).join("\n") || "Worker build failed");
  }
}

async function copyDirIfExists(srcDir: string, destDir: string): Promise<void> {
  if (!existsSync(srcDir)) return;
  await mkdir(destDir, { recursive: true });
  await cp(srcDir, destDir, { recursive: true, force: true, filter: src => !src.endsWith(".stamp") });
}

/** Worker + (optional) WASM pkg at dist/ai/<game>/, where the worker imports "./wasm/pkg/...". */
async function buildGameWorker(game: string, outdir: string, withWasm: boolean): Promise<void> {
  const out = path.join(outdir, "ai", game);
  try {
    await mkdir(out, { recursive: true });
    await buildWorker(path.join(aiDir(game), `${game}.worker.ts`), out);
    if (withWasm) await copyDirIfExists(pkgDir(game), path.join(out, "wasm", "pkg"));
  } catch (e) {
    console.log(`⚠️  Failed to build/copy ${game} worker assets: ${e instanceof Error ? e.message : String(e)}\n`);
  }
}

/**
 * Atari Go ships content-addressed: each release lives at dist/ai/atari-go/<sha256>/ so an open tab
 * keeps its own worker/WASM/glue URLs throughout a release swap. Returns the worker URL for the app.
 */
async function buildAtariGoRelease(outdir: string): Promise<string> {
  const atariOut = path.join(outdir, "ai", "atari-go");
  const atariSrc = aiDir("atari-go");
  const atariWasm = "wasm/pkg/atari_go_ai_bg.wasm";
  if (!existsSync(path.join(atariSrc, atariWasm))) {
    console.warn("Atari Go WASM unavailable. The client will use assisted training.");
    return "./ai/atari-go/atari-go.worker.js";
  }
  const staging = path.join(atariOut, ".bundle");
  await mkdir(staging, { recursive: true });
  await buildWorker(path.join(atariSrc, "atari-go.worker.ts"), staging);
  await copyDirIfExists(path.join(atariSrc, "wasm/pkg"), path.join(staging, "wasm/pkg"));
  const files: Record<string, string> = {};
  for (const name of ["atari-go.worker.js", "wasm/pkg/atari_go_ai.js", atariWasm]) {
    const bytes = await Bun.file(path.join(staging, name)).arrayBuffer();
    files[name] = createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
  }
  const revision = createHash("sha256").update(JSON.stringify(files)).digest("hex");
  await rename(staging, path.join(atariOut, revision));
  // Static installs can still have open tabs using the original unversioned URLs.
  // The release build receives the previously served asset tree. A fresh install
  // has no previous clients and exposes the new files at both sets of URLs.
  const legacySource = process.env.ATARI_GO_PREVIOUS_ASSETS || path.join(atariOut, revision);
  for (const name of ["atari-go.worker.js", "atari-go.worker.js.map", "wasm"]) {
    await cp(path.join(legacySource, name), path.join(atariOut, name), { recursive: true });
  }
  if (process.env.ATARI_GO_PREVIOUS_ASSETS) {
    for (const entry of await readdir(legacySource, { withFileTypes: true })) {
      if (entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name) && entry.name !== revision) {
        await cp(path.join(legacySource, entry.name), path.join(atariOut, entry.name), { recursive: true });
      }
    }
  }
  await Bun.write(path.join(atariOut, "release.json"), JSON.stringify({ revision, files }, null, 2) + "\n");
  return `./ai/atari-go/${revision}/atari-go.worker.js`;
}

// ============================================================================
// Main build
// ============================================================================

console.log("\n🚀 Starting build process...\n");

const cliConfig = parseBuildArgs(process.argv.slice(2));
const skipWasm = cliConfig.skipWasm || false;
delete cliConfig.skipWasm;

const outdir = cliConfig.outdir || path.join(root, "dist");
if (typeof outdir !== "string") throw new TypeError("Build outdir must be a string");

if (skipWasm) console.log("⏭️  Skipping WASM build (--skip-wasm flag)\n");
else await buildAllWasm();

if (existsSync(outdir)) {
  console.log(`🗑️ Cleaning previous build at ${outdir}`);
  await rm(outdir, { recursive: true, force: true });
}

const start = performance.now();
const define = { "process.env.NODE_ENV": JSON.stringify("production") };
const userDefine = (typeof cliConfig.define === "object" && cliConfig.define) || {};

// Workers are independent of the app bundles; only the Atari Go release URL feeds the main build.
const workers = Promise.all([
  ...JS_WORKERS.map(game => buildGameWorker(game, outdir, false)),
  ...WASM_ENGINES.filter(e => e.game !== "atari-go").map(e => buildGameWorker(e.game, outdir, true)),
]);
const atariWorkerPath = await buildAtariGoRelease(outdir);

console.log("📄 Building main app (index.html) and admin spectator page\n");
const adminEntrypoint = path.resolve("src", "admin", "spectator.html");
const [mainResult, adminResult] = await Promise.all([
  Bun.build({
    entrypoints: [path.resolve("src", "index.html")],
    outdir, plugins: [plugin], minify: true, target: "browser", sourcemap: "linked",
    ...cliConfig,
    define: { ...define, ...userDefine, CRJM_BUILT_ATARI_WORKER: JSON.stringify(atariWorkerPath) },
  }),
  existsSync(adminEntrypoint)
    ? Bun.build({
      entrypoints: [adminEntrypoint],
      outdir: path.join(outdir, "admin"), plugins: [plugin], minify: true, target: "browser", sourcemap: "linked",
      define, ...cliConfig,
    })
    : null,
]);

if (!mainResult.success) {
  console.error("❌ Main build failed:");
  mainResult.logs.forEach(log => console.error(log));
  process.exit(1);
}
if (adminResult && !adminResult.success) {
  console.error("⚠️ Admin spectator build failed:");
  adminResult.logs.forEach(log => console.error(log));
}

await Promise.all([workers, copyFile(path.join(root, "src", "runtime-config.js"), path.join(outdir, "runtime-config.js"))]);

const formatFileSize = (bytes: number): string => {
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let unit = 0;
  for (; size >= 1024 && unit < units.length - 1; unit++) size /= 1024;
  return `${size.toFixed(2)} ${units[unit]}`;
};
console.table(mainResult.outputs.map(o => ({ File: path.relative(root, o.path), Type: o.kind, Size: formatFileSize(o.size) })));
console.log(`\n✅ Build completed in ${(performance.now() - start).toFixed(2)}ms\n`);
