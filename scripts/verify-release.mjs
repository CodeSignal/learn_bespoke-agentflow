#!/usr/bin/env node
/**
 * Boots release.tar.gz the way a session does and fails if anything a learner
 * or the grader needs is broken. Run `npm run pack` first.
 *
 * 1. Unpack into an empty directory and add .config/config.json, as setup.sh does.
 * 2. Start the server with no node_modules and no API keys.
 * 3. Check the editor page, the model configuration and saving the canvas.
 * 4. Run a workflow that needs no model (Start → Approval) so a run record is written.
 * 5. Run the report and check it describes the workflow and the run.
 */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const TARBALL = path.join(ROOT, 'release.tar.gz');
const PORT = 3000 + Math.floor(Math.random() * 1000) + 1000;
const BASE = `http://127.0.0.1:${PORT}`;

function fail(message) {
  throw new Error(message);
}

async function waitForServer(server) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) fail(`The server exited with code ${server.exitCode}.`);
    try {
      const response = await fetch(`${BASE}/api/config`);
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  fail('The server did not answer within 15 seconds.');
}

async function request(method, url, body) {
  const response = await fetch(`${BASE}${url}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  if (!response.ok) fail(`${method} ${url} answered ${response.status}: ${text}`);
  return text;
}

if (!fs.existsSync(TARBALL)) fail('release.tar.gz is missing: run `npm run pack` first.');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentflow-release-'));
let server;
let output = '';
try {
  execFileSync('tar', ['-xzf', TARBALL, '-C', dir]);
  if (fs.existsSync(path.join(dir, 'node_modules'))) fail('The release contains node_modules.');
  if (fs.existsSync(path.join(dir, '.config'))) fail('The release contains .config/, which would overwrite the session’s.');
  fs.mkdirSync(path.join(dir, '.config'));
  fs.copyFileSync(path.join(ROOT, '.config', 'config.json'), path.join(dir, '.config', 'config.json'));

  const env = { ...process.env, PORT: String(PORT), PROJECT_ROOT: dir };
  delete env.OPENAI_API_KEY;
  delete env.ANTHROPIC_API_KEY;
  // Its own process group, so stopping it also stops the node process npm starts.
  server = spawn('npm', ['run', 'start:prod'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  server.stdout.on('data', (chunk) => (output += chunk));
  server.stderr.on('data', (chunk) => (output += chunk));
  await waitForServer(server);

  const page = await request('GET', '/');
  if (!page.includes('id="canvas-container"')) fail('GET / did not return the editor page.');
  const config = JSON.parse(await request('GET', '/api/config'));
  if (!config.defaultModel || !config.providers?.length) fail('GET /api/config returned no models.');

  const graph = {
    nodes: [
      { id: 'start', type: 'start', x: 0, y: 0, data: { initialInput: 'Release check' } },
      { id: 'review', type: 'approval', x: 200, y: 0, data: { prompt: 'Approve?' } }
    ],
    connections: [{ source: 'start', target: 'review', sourceHandle: 'output', targetHandle: 'input' }]
  };
  await request('PUT', '/api/workflow', { workflow: graph });
  const run = JSON.parse(await request('POST', '/api/run', { graph }));
  if (run.status !== 'paused') fail(`The run ended as "${run.status}" instead of pausing at the approval.`);
  if (fs.readdirSync(path.join(dir, 'data', 'runs')).length !== 1) fail('The run record was not saved.');

  const report = execFileSync('npm', ['--silent', 'run', 'report'], { cwd: dir, env, encoding: 'utf-8' });
  for (const expected of ['# AgentFlow report', "the learner's canvas", 'Runs: 1 saved run (1 paused)']) {
    if (!report.includes(expected)) fail(`The report does not contain "${expected}":\n${report}`);
  }
  console.log('Release verified: editor, model configuration, saved canvas, run record and report.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  if (output) console.error(`Server output:\n${output}`);
  process.exitCode = 1;
} finally {
  if (server?.pid) {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      // already stopped
    }
  }
  server?.stdout.destroy();
  server?.stderr.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
}
