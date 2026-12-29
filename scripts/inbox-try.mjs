// Try the inbox on this PC, with made-up data:
//
//   node scripts/inbox-try.mjs [--no-build]
//
// Builds the app and starts the real server on 127.0.0.1 with its own new folder in the temp
// directory. You log in with a made-up passcode; Enter prints a 6-digit code, in place of an
// authenticator app. Nothing touches the live dashboard. Ctrl+C stops it.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';

register();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { AuthStore } = await import('../server/inbox/auth/store.ts');
const { base32Decode, hotp, stepAt } = await import('../server/inbox/auth/totp.ts');
const { seed } = await import('./inbox-fixture.ts');

if (!process.argv.includes('--no-build')) {
  console.log('Building (about 20 seconds)...');
  for (const a of ['node_modules/typescript/bin/tsc -b', 'node_modules/vite/bin/vite.js build --logLevel error', 'scripts/bundle-server.mjs']) execFileSync(process.execPath, a.split(' '), { cwd: ROOT, stdio: 'inherit' });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-try-'));
seed(dir, 'main');
const PASS = 'try-it-passcode-only';
const store = new AuthStore(dir);
const ticket = (await store.login({ passcode: PASS, setup: store.setPasscode(PASS) })).enrol;
let step = stepAt(Date.now());
store.confirmEnrol(ticket.id, hotp(base32Decode(ticket.secret), step));
fs.writeFileSync(path.join(dir, 'inbox-enabled'), 'on');
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ title: 'Inbox demo', categories: [] }));

const tryPort = (p) => new Promise((done) => { const s = net.createServer(); s.once('error', () => done(0)); s.listen(p, '127.0.0.1', () => { const got = s.address().port; s.close(() => done(got)); }); });
const port = (await tryPort(Number(process.env.TRY_PORT ?? 4180))) || (await tryPort(0));
const server = spawn(process.execPath, [path.join(ROOT, 'dist-server/server.mjs')], {
  // UniFi and the rest point nowhere, so the demo never talks to real equipment.
  env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, BROKER_BIND: '127.0.0.1', PORT: String(port), INBOX_DATA_DIR: dir, CONFIG_PATH: path.join(dir, 'config.json'), UNIFI_URL: 'http://127.0.0.1:9', PROXMOX_HOST: '127.0.0.1' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const base = `http://localhost:${port}`;
let up = false;
for (let i = 0; i < 80 && !up; i++) { try { up = (await fetch(base + '/api/health')).ok; } catch { /* starting */ } if (!up) await new Promise((r) => setTimeout(r, 150)); }
if (!up) { console.error('The demo server did not start.'); server.kill(); process.exit(1); }

// Each code works once, so never print the same one twice. The server accepts the next step early.
function printCode() {
  const now = stepAt(Date.now());
  const next = Math.max(step + 1, now);
  if (next > now + 1) { console.log(`Wait ${Math.ceil(((next - 1) * 30_000 - Date.now()) / 1000)} seconds, then press Enter again.`); return; }
  step = next;
  console.log(`6-digit code: ${hotp(base32Decode(ticket.secret), step)}   (works once, for about a minute; Enter prints another)`);
}

console.log(`\nOpen ${base}/#inbox`);
console.log(`Passcode: ${PASS}`);
printCode();
console.log('Ctrl+C stops the demo.\n');
const stop = () => { server.once('exit', () => process.exit(0)); server.kill(); };
const rl = readline.createInterface({ input: process.stdin });
rl.on('SIGINT', stop);
rl.on('line', printCode);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
