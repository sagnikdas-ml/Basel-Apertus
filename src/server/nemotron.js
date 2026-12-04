import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export function createNemotronBridge(env = process.env) {
  const python = env.NEMOTRON_PYTHON || fileURLToPath(new URL('../../.venv-session/bin/python', import.meta.url));
  const child = spawn(python, ['-u', fileURLToPath(new URL('../session/nemotron_worker.py', import.meta.url))], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, ...env } });
  const pending = new Map();
  let sequence = 0;
  const bridge = {
    ready: false, error: '',
    request(op, stream, data = {}) {
      if (!bridge.ready) return Promise.reject(new Error(bridge.error || 'NVIDIA voice model is loading. Please wait.'));
      if (pending.size >= 40) return Promise.reject(new Error('Voice processing is behind. Please pause and try again.'));
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('NVIDIA voice processing timed out. Please restart the session.')); }, 30000);
        pending.set(id, { resolve, reject, timer });
        child.stdin.write(JSON.stringify({ id, op, stream, ...data }) + '\n');
      });
    },
    close() { child.kill(); },
  };
  const failed = () => {
    bridge.ready = false; bridge.error = 'NVIDIA voice service stopped. Restart npm run session.';
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error(bridge.error)); }
    pending.clear();
  };
  child.on('error', failed); child.on('exit', failed); child.stdin.on('error', failed);
  createInterface({ input: child.stdout }).on('line', line => {
    try {
      const event = JSON.parse(line);
      if (event.type === 'ready') { bridge.ready = true; console.log('NVIDIA session authentication ready.'); return; }
      const item = pending.get(event.id); if (!item) return;
      clearTimeout(item.timer); pending.delete(event.id);
      if (event.error) item.reject(new Error('NVIDIA could not process this turn. Please repeat.'));
      else item.resolve(event.result);
    } catch { /* Library diagnostics must not become protocol messages. */ }
  });
  return bridge;
}
