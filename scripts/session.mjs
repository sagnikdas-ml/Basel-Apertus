import 'dotenv/config';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const python = process.env.NEMOTRON_PYTHON || fileURLToPath(new URL('../.venv-session/bin/python', import.meta.url));
if (!existsSync(python)) {
  console.error('Run npm run session:setup once to install the NVIDIA Python runtime.'); process.exit(1);
}
console.log('Starting Nemotron session authentication + ElevenLabs live STT/TTS. Model downloads on first launch.');
const env = { ...process.env, AURI_SESSION_MODE: '1', OTP_REQUIRED: process.env.OTP_REQUIRED || '1', NEMOTRON_PYTHON: python };
const children = [spawn(process.execPath, ['src/server/index.js'], { cwd: root, env, stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0'], { cwd: root, env, stdio: 'inherit' })];
let stopping = false;
const stop = code => { if (stopping) return; stopping = true; for (const child of children) child.kill('SIGTERM'); process.exitCode = code; };
for (const child of children) { child.on('error', () => stop(1)); child.on('exit', code => stop(code || 0)); }
process.on('SIGINT', () => stop(0)); process.on('SIGTERM', () => stop(0));
