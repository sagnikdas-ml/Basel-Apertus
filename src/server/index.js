import 'dotenv/config';
import { createApp } from './app.js';
const port = Number(process.env.PORT || 3001);
const app = await createApp({ ...process.env, AURI_DATA_DIR: process.env.AURI_DATA_DIR || '.local/auri' });
const server = app.listen(port, '127.0.0.1', () => console.log(`Auri API listening on http://127.0.0.1:${port}`));

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { app.locals.closeVoiceSession(); server.close(() => process.exit(0)); });
