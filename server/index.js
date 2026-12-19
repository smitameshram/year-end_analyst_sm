// Start-up: validate config, build the app with the real Gemini client, listen,
// and shut down cleanly when Cloud Run sends SIGTERM.

import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { generateJSON } from './gemini.js';

const config = loadConfig();
config.warnings.forEach((w) => console.warn(`⚠ ${w}`));
console.log(`Auth mode: ${config.authMode}`);

const server = createApp(config, { generate: generateJSON })
  .listen(config.port, () => console.log(`Year-in-Review Analyst listening on :${config.port}`));

process.on('SIGTERM', () => server.close(() => process.exit(0)));
