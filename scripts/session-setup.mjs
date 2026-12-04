import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
for (const args of [['venv', '.venv-session', '--python', '3.12', '--allow-existing'], ['pip', 'install', '--python', '.venv-session/bin/python', '-r', 'src/session/requirements.txt']]) {
  const result = spawnSync('uv', args, { cwd: root, stdio: 'inherit' });
  if (result.error) { console.error('Install uv first: https://docs.astral.sh/uv/getting-started/installation/'); process.exit(1); }
  if (result.status) process.exit(result.status);
}
