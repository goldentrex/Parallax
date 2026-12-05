import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { logSafe } from './logger.js';

const config = loadConfig();
const app = createApp({ config });

const server = app.listen(config.port, '0.0.0.0', () => {
  logSafe({
    event: 'server_started',
    backend: config.backend,
    model: config.visionModel,
    note: `Listening on 0.0.0.0:${config.port} (TTS=${config.ttsModel})`,
  });
});

server.headersTimeout = 65_000;
server.requestTimeout = 60_000;

function shutdown(signal: string) {
  logSafe({ event: 'server_stopping', note: signal });
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
