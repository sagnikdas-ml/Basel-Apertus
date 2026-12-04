import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
const file = new URL('../.env', import.meta.url);
let content = existsSync(file) ? readFileSync(file, 'utf8') : readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
for (const [key, value] of Object.entries({ VOICEPRINT_SERVICE_URL: 'http://127.0.0.1:8001', VOICEPRINT_SERVICE_TOKEN: randomBytes(32).toString('hex') })) {
  const expression = new RegExp(`^${key}=(.*)$`, 'm'); const current = content.match(expression);
  if (current && current[1].trim()) continue;
  if (current) content = content.replace(expression, `${key}=${value}`);
  else content += `\n${key}=${value}\n`;
}
writeFileSync(file, content, { mode: 0o600 });
console.log('Private voice service configured in .env; existing API credentials preserved.');
