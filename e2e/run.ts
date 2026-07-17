import "dotenv/config";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { createE2eEnvironment } from "./environment.js";

const env = createE2eEnvironment();
const require = createRequire(import.meta.url);
function run(cli: string, args: string[]) {
  const result = spawnSync(process.execPath, [require.resolve(cli), ...args], { cwd: process.cwd(), env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try { if ((await fetch("http://127.0.0.1:3100/api/health")).ok) return; } catch { /* server is still starting */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("E2E server did not become healthy within 15 seconds.");
}

run("prisma/build/index.js", ["migrate", "deploy"]);
run("tsx/cli", ["e2e/seed.ts"]);
const server = spawn(process.execPath, ["--import", "tsx", "server.ts"], { cwd: process.cwd(), env, stdio: "inherit" });
try {
  await waitForServer();
  run("@playwright/test/cli", ["test", ...process.argv.slice(2)]);
} finally {
  server.kill();
  await Promise.race([new Promise(resolve => server.once("exit", resolve)), new Promise(resolve => setTimeout(resolve, 3_000))]);
  if (server.exitCode === null && process.platform === "win32") spawnSync("taskkill", ["/pid", String(server.pid), "/t", "/f"], { stdio: "ignore" });
}
