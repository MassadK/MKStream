// Starts the PC side of MKStream. Settings (environment): PORT, DATA_DIR.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 48190;
const dataDir = process.env.DATA_DIR || join(here, '..', 'data');
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));

mkdirSync(join(dataDir, 'test-video'), { recursive: true });
const app = createApp({ version, sampleDir: join(here, 'sample'), dataDir, ahead: true });
app.on('error', (e) => {
  const inUse = /** @type {NodeJS.ErrnoException} */ (e).code === 'EADDRINUSE';
  console.error(inUse ? `MKStream is already running on this PC (port ${port}).` : e.message);
  process.exit(1);
});
app.listen(port, () => console.log(`MKStream is running on this PC (port ${port}). Keep this window open.`));
