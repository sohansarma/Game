// Where the API tests run: a fresh Node server (default), or – with
// TIDEPOP_TEST_BASE=http://localhost:8790 – an already running server such as
// the Cloudflare build under `wrangler dev` (see docs/cloudflare.md). Started
// with ADMIN_KEY=team-key so the team-only endpoints can be checked too.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server/server.js';

export const remote = !!process.env.TIDEPOP_TEST_BASE;

export async function startTarget(name, opts = {}) {
  if (remote) return { base: process.env.TIDEPOP_TEST_BASE.replace(/\/$/, ''), store: null, dir: null, close() {} };
  const dir = mkdtempSync(path.join(tmpdir(), `tidepop-${name}-`));
  const { server, store } = createServer({ dataDir: dir, runClock: false, ...opts });
  await new Promise((r) => server.listen(0, r));
  return {
    base: `http://127.0.0.1:${server.address().port}`, store, dir,
    close() { server.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}
