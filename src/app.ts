import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Application } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { corsOptions } from './config/cors.js';
import { logger } from './config/logger.js';
import { errorHandler } from './middlewares/error-handler.js';
import { globalRateLimiter } from './middlewares/rate-limiter.js';
import router from './routes/index.js';
import { NotFoundError } from './shared/errors/index.js';

export const app: Application = express();

// Security Headers
app.use(helmet());

// Cross-Origin Resource Sharing
app.use(cors(corsOptions));

// Global Rate Limiting
app.use(globalRateLimiter);

// Pino HTTP request logging
app.use(
  pinoHttp({
    logger,
    autoLogging: {
      ignore: (req) => req.url === '/api/v1/health',
    },
  }),
);

// Body Parsers
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// Application API Routes
app.use('/api/v1', router);

// Catch-all 404 Handler
app.use((_req, _res, next) => {
  next(new NotFoundError('The requested endpoint was not found on this server'));
});

// Centralized Error Handling Middleware
app.use(errorHandler);
