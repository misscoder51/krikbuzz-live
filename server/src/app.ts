import fs from 'fs';
import path from 'path';
import cors from 'cors';
import express, { Express, Request, Response } from 'express';
import { getEnv } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import apiRoutes from './routes';

export interface CreateAppOptions {
  clientDistPath?: string;
}

export function resolveDefaultClientDistPath(): string {
  // Works both from src/app.ts (via tsx) and compiled dist/app.js.
  return path.resolve(__dirname, '../../client/dist');
}

export function createApp(options: CreateAppOptions = {}): Express {
  const env = getEnv();
  const app = express();

  app.disable('x-powered-by');

  const allowedOrigins = env.CLIENT_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow same-origin/non-browser requests (e.g. curl, server-to-server, tests).
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true
    })
  );

  app.use(express.json({ limit: '1mb' }));

  app.use('/api', apiRoutes);
  app.use('/api', notFoundHandler);

  // Serve the built React frontend from the same Node.js service when available.
  const clientDistPath = options.clientDistPath ?? resolveDefaultClientDistPath();
  const indexHtmlPath = path.join(clientDistPath, 'index.html');

  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(clientDistPath));

    app.get('*', (req: Request, res: Response, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  }

  app.use(errorHandler);

  return app;
}
