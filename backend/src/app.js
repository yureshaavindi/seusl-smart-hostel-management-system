import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { getDatabaseState } from './config/database.js';
import { allowedFrontendOrigins } from './config/frontendOrigins.js';
import { trustedProxyAddresses } from './config/trustedProxies.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import roomRoutes from './routes/rooms.js';
import feeRoutes from './routes/fees.js';
import contactRoutes from './routes/contact.js';
import messageRoutes from './routes/messages.js';
import announcementRoutes from './routes/announcements.js';
import hostelRuleRoutes from './routes/hostelRules.js';
import profileRoutes from './routes/profile.js';
import complaintEvidenceRoutes from './routes/complaintEvidence.js';
import hostelAssistantRoutes from './routes/hostelAssistant.js';

export function sanitizeErrorStack(error, req) {
  let stack = typeof error?.stack === 'string' ? error.stack : '';
  const sensitiveValues = [
    ...Object.values(req.body || {}),
    req.user?.fullName,
    req.user?.registrationNumber,
    req.user?.email,
    req.user?.phone,
    req.user?.address
  ].filter(value => typeof value === 'string' && value.length >= 4);
  for (const value of sensitiveValues) stack = stack.split(value).join('[redacted]');
  return stack
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[MongoDB URI redacted]')
    .replace(/\b(password|passwd|pwd|token|secret|authorization|cookie)(\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1$2[redacted]')
    .slice(0, 12000);
}

export function sanitizeErrorMessage(value) {
  return String(value || 'Unknown server error')
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[MongoDB URI redacted]')
    .replace(/\b(password|passwd|pwd|token|secret|authorization|cookie)(\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1$2[redacted]')
    .slice(0, 500);
}

export function createApp() {
  const app = express();
  app.set('trust proxy', trustedProxyAddresses(process.env.TRUST_PROXY_CIDRS));
  const allowedOrigins = allowedFrontendOrigins(process.env.FRONTEND_ORIGINS, process.env.NODE_ENV === 'production');

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      // Requests without an Origin header include local health checks and server-to-server calls.
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      return callback(new Error('Origin is not allowed by CORS'));
    },
    credentials: true
  }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      success: true,
      service: 'seusl-smart-hostel-api',
      status: 'ok',
      database: getDatabaseState(),
      timestamp: new Date().toISOString()
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api', profileRoutes);
  app.use('/api/contact-messages', contactRoutes);
  app.use('/api', messageRoutes);
  app.use('/api', announcementRoutes);
  app.use('/api', hostelRuleRoutes);
  app.use('/api', feeRoutes);
  app.use('/api', roomRoutes);
  app.use('/api', complaintEvidenceRoutes);
  app.use('/api', hostelAssistantRoutes);
  app.use('/api/admin', adminRoutes);

  app.use((_req, res) => {
    res.status(404).json({ success: false, message: 'API route not found.' });
  });

  app.use((error, req, res, _next) => {
    if (error.message === 'Origin is not allowed by CORS') {
      return res.status(403).json({ success: false, message: 'Request origin is not allowed.' });
    }
    if (error instanceof SyntaxError && 'body' in error) {
      return res.status(400).json({ success: false, message: 'Invalid JSON request body.' });
    }
    const requestId = randomUUID();
    const validationFields = error?.errors ? Object.keys(error.errors) : error?.path ? [error.path] : [];
    const duplicateKeyFields = error?.keyPattern ? Object.keys(error.keyPattern) : [];
    console.error('[api] Request failed.', {
      requestId, method: req.method, path: req.path, errorName: error?.name,
      mongoCode: error?.code, mongoCodeName: error?.codeName,
      errorMessage: sanitizeErrorMessage(error?.message),
      ...(validationFields.length ? { validationFields } : {}),
      ...(duplicateKeyFields.length ? { duplicateKeyFields } : {}),
      ...(req.apiOperation ? { operation: req.apiOperation } : {}),
      ...(req.apiStage ? { stage: req.apiStage } : {}),
      errorStack: sanitizeErrorStack(error, req)
    });
    return res.status(500).json({ success: false, message: 'Internal server error.', requestId });
  });

  return app;
}
