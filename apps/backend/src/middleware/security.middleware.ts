import cors from 'cors';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';

function getAllowedOrigins(): string[] {
  const configured = env.FRONTEND_URL.split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (env.NODE_ENV !== 'production') {
    const devDefaults = ['http://localhost:5173', 'http://localhost:4173', 'http://localhost:3000'];
    for (const origin of devDefaults) {
      if (!configured.includes(origin)) {
        configured.push(origin);
      }
    }
  }

  return configured;
}

export function createCorsMiddleware() {
  const allowedOrigins = getAllowedOrigins();

  return cors({
    origin(origin, callback) {
      // Allow requests with no Origin header (curl, server-to-server, Supertest)
      if (!origin) {
        callback(null, true);
        return;
      }

      const normalizedOrigin = origin.replace(/\/+$/, '');
      if (allowedOrigins.includes(normalizedOrigin)) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  });
}

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}
