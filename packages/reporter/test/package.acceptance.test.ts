import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";

const run = promisify(execFile);
const packageDir = join(import.meta.dirname, "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const tsup = createRequire(import.meta.url).resolve("tsup/dist/cli-default.js");
const playwrightDir = dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json"));

interface PackageJson {
  name: string;
  exports: Record<string, { import: { default: string }; require: { default: string } }>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

let workDir: string;
let consumer: string;
let manifest: PackageJson;
let packed: string[];

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "testpulse-pack-"));
  const staged = join(workDir, "staged");
  await mkdir(staged);
  // Build exactly as `npm run build` does, but into a scratch copy so the workspace's dist is untouched.
  await run(process.execPath, [tsup, "--out-dir", join(staged, "dist")], { cwd: packageDir, timeout: 120_000 });
  await cp(join(packageDir, "package.json"), join(staged, "package.json"));
  await cp(join(packageDir, "README.md"), join(staged, "README.md"));
  const { stdout } = await run(npm, ["pack", "--json", "--pack-destination", workDir], {
    cwd: staged,
    timeout: 60_000,
    env: { ...process.env, npm_config_ignore_scripts: "true", npm_config_offline: "true" },
  });
  const [summary] = JSON.parse(stdout) as Array<{ filename: string; files: Array<{ path: string }> }>;
  if (!summary) throw new Error("npm pack printed no summary");
  packed = summary.files.map(({ path }) => path);

  consumer = join(workDir, "consumer");
  const installed = join(consumer, "node_modules", "@testpulse", "reporter");
  await mkdir(installed, { recursive: true });
  await run("tar", ["-xzf", join(workDir, summary.filename), "-C", installed, "--strip-components=1"]);
  await mkdir(join(consumer, "node_modules", "@playwright"), { recursive: true });
  await symlink(playwrightDir, join(consumer, "node_modules", "@playwright", "test"), "dir");
  await writeFile(join(consumer, "package.json"), JSON.stringify({ name: "clean-consumer", private: true }));
  manifest = JSON.parse(await readFile(join(installed, "package.json"), "utf8")) as PackageJson;
}, 180_000);

afterAll(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true });
});

it("[SC-REP-011] packs only the built files, the README and the manifest", () => {
  expect(packed.length).toBeGreaterThan(2);
  for (const path of packed) expect(path).toMatch(/^(dist\/.+|README\.md|package\.json)$/);
  for (const entry of Object.values(manifest.exports)) {
    expect(packed).toContain(entry.import.default.replace(/^\.\//, ""));
    expect(packed).toContain(entry.require.default.replace(/^\.\//, ""));
  }
});

it("[SC-REP-011] has no runtime dependency on @testpulse/shared", async () => {
  expect(manifest.dependencies ?? {}).not.toHaveProperty("@testpulse/shared");
  expect(Object.keys(manifest.peerDependencies ?? {})).toEqual(["@playwright/test"]);
  const dist = join(consumer, "node_modules", "@testpulse", "reporter", "dist");
  for (const file of await readdir(dist)) {
    if (!/\.(c|m)?js$/.test(file)) continue;
    const code = await readFile(join(dist, file), "utf8");
    // The manifest is inlined for the version, so look for module loads, not the bare name.
    expect(code, file).not.toMatch(/(?:\bfrom|\bimport\(|\brequire\()\s*["']@testpulse\/shared(?:\/[^"']*)?["']/);
    expect(code, file).not.toMatch(/(?:\bfrom|\bimport\(|\brequire\()\s*["']zod(?:\/[^"']*)?["']/);
  }
});

it("[SC-REP-011] resolves every export from a clean project with import and require", async () => {
  const specifiers = Object.keys(manifest.exports).map((key) => `${manifest.name}${key.slice(1)}`);
  expect(specifiers).toContain("@testpulse/reporter");
  const probe = `
    const { createRequire } = await import("node:module");
    const require = createRequire(process.cwd() + "/package.json");
    const out = {};
    for (const specifier of ${JSON.stringify(specifiers)}) {
      const esm = await import(specifier);
      const cjs = require(specifier);
      out[specifier] = { esm: typeof esm.default, cjs: typeof (cjs.default ?? cjs) };
    }
    console.log(JSON.stringify(out));
  `;
  const { stdout } = await run(process.execPath, ["--input-type=module", "-e", probe], {
    cwd: consumer,
    timeout: 30_000,
  });
  const loaded = JSON.parse(stdout) as Record<string, { esm: string; cjs: string }>;
  for (const specifier of specifiers) expect(loaded[specifier]).toEqual({ esm: "function", cjs: "function" });
}, 40_000);
