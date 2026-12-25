import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseFlags } from "../lib/flags.js";

const cli = fileURLToPath(new URL("../cli.js", import.meta.url));

// Make attempted side effects visible even if the CLI catches their errors.
const sideEffectGuard = `
  import fs from "node:fs";
  import childProcess from "node:child_process";
  import { syncBuiltinESMExports } from "node:module";
  function unexpected() {
    process.stderr.write("Unexpected dry-run side effect\\n");
    throw new Error("Unexpected dry-run side effect");
  }
  for (const method of ["mkdirSync", "rmSync", "unlinkSync", "writeFileSync"]) {
    fs[method] = unexpected;
  }
  childProcess.execSync = unexpected;
  process.chdir = unexpected;
  syncBuiltinESMExports();
`;

function preview(cwd, ...args) {
  const result = spawnSync(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(sideEffectGuard)}`, cli, ...args],
    {
      cwd,
      encoding: "utf8",
      timeout: 5000,
      env: { ...process.env, npm_config_user_agent: "npm/11", npm_execpath: "", BUN: "" },
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  return result.stdout;
}

test("non-interactive aliases and a forwarded separator parse as options", () => {
  for (const alias of ["--yes", "-y", "--no-interactive"]) {
    const flags = parseFlags(["--", alias, "--no-git", "-d", "demo", "--axios"]);
    assert.equal(flags.yes, true);
    assert.equal(flags.gitInit, false);
    assert.equal(flags.dryRun, true);
    assert.equal(flags.projectName, "demo");
    assert.deepEqual(flags.npmPackages, ["axios"]);
  }
});

test("Vite previews scaffold, package, editor, git and dev commands into a new target", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "esyt-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const output = preview(cwd, "--yes", "--dry-run", "-vite", "-ts", "demo", "--firebase", "--zod", "-code");

  assert.match(output, /npm create vite@latest demo -- --template react-ts/);
  assert.match(output, /npm i firebase/);
  assert.match(output, /npm i zod/);
  assert.match(output, /\[dry-run\] code \./);
  assert.match(output, /\[dry-run\] git init/);
  assert.match(output, /npm run dev/);
  assert.deepEqual(readdirSync(cwd), []);
});

test("Next previews package setup without touching an existing project", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "esyt-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const target = join(cwd, "demo");
  mkdirSync(join(target, ".git"), { recursive: true });
  writeFileSync(join(target, ".git", "HEAD"), "keep\n");
  writeFileSync(join(target, "README.md"), "keep this too\n");

  const output = preview(cwd, "--no-interactive", "-d", "-next", "-ts", "demo", "--tailwindcss", "--no-git", "--no-dev");

  assert.match(output, /create-next-app@latest demo --ts .* --disable-git/);
  assert.match(output, /npm i tailwindcss @tailwindcss\/postcss postcss/);
  assert.doesNotMatch(output, /\[dry-run\] (git init|npm run dev)/);
  assert.equal(readFileSync(join(target, ".git", "HEAD"), "utf8"), "keep\n");
  assert.equal(readFileSync(join(target, "README.md"), "utf8"), "keep this too\n");
  assert.deepEqual(readdirSync(target).sort(), [".git", "README.md"]);
});
