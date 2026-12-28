// Starts MKStream's server. Settings (environment): PORT, DATA_DIR, and ON_TV=1 when it runs beside the app on the TV.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { createPc } from './lib/pc.js';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 48190;
const onTv = process.env.ON_TV === '1';
const dataDir = process.env.DATA_DIR || join(here, '..', 'data');
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));

// The sign-in is nobody else's.
if (onTv) process.umask(0o077);
const pc = onTv ? createPc({ settingsFile: join(here, '..', 'server.json'), dataDir }) : null;
// What was chosen on the PC is there before anything is asked.
await pc?.up();

mkdirSync(join(dataDir, 'test-video'), { recursive: true });
const app = createApp({ version, sampleDir: join(here, 'sample'), dataDir, pc, ahead: !onTv });
app.on('error', (e) => {
  const inUse = /** @type {NodeJS.ErrnoException} */ (e).code === 'EADDRINUSE';
  console.error(inUse ? `MKStream is already running (port ${port}).` : e.message);
  process.exit(1);
});
// On the TV only the app beside it, and the TV's own player, may ask.
app.listen(port, onTv ? '127.0.0.1' : undefined, () => console.log(onTv ? 'MKStream is running on the TV.' : `MKStream is running on this PC (port ${port}).`));
