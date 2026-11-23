import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level:
    env.NODE_ENV === 'test'
      ? 'silent'
      : env.LOG_LEVEL || (env.NODE_ENV === 'development' ? 'debug' : 'info'),
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level: (label) => ({ level: label }),
  },
});
