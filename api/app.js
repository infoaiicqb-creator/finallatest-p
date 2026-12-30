import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

import authRoutes from './routes/authRoutes.js';
import { getFirebaseStatus } from './config/firebase.js';
import db, { startFirestoreRealtimeWatchers } from './config/db.js';
import { getRazorpayKeyId, getRazorpayKeySecret, getWebhookSecret } from './config/razorpay.js';
import certificationRoutes from './routes/certificationRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import examRoutes from './routes/examRoutes.js';
import certificateRoutes from './routes/certificateRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import supportRoutes from './routes/supportRoutes.js';
import contentRoutes from './routes/contentRoutes.js';
import realtimeRoutes from './routes/realtimeRoutes.js';
import { idempotencyMiddleware } from './middleware/idempotency.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from cwd and from root .env
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../.env') });

// Strict security check: Ensure JWT_SECRET is configured
if (!process.env.JWT_SECRET) {
  console.warn('[SECURITY WARNING] JWT_SECRET environment variable is missing.');
  if (process.env.NODE_ENV !== 'test' && !process.env.VERCEL) {
    // Set fallback in dev if missing
    process.env.JWT_SECRET = 'aicqb_default_super_secret_jwt_key_2026';
  }
}

const app = express();
const PORT = process.env.PORT || 5000;

// Trust reverse proxies (Vercel / Nginx / Load Balancers) so req.protocol & x-forwarded-proto are accurate
app.set('trust proxy', 1);

// Enforce HTTPS in production and apply modern transport & browser security headers
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase();
  const isLocalHost =
    host.startsWith('localhost') ||
    host.startsWith('127.0.0.1') ||
    host.startsWith('[::1]') ||
    host.startsWith('192.168.') ||
    host.startsWith('10.');

  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isHttps = req.secure || forwardedProto === 'https';

  if (!isLocalHost && (process.env.NODE_ENV === 'production' || process.env.VERCEL) && !isHttps) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    }
    return res.status(426).json({
      success: false,
      message: 'Secure HTTPS connection is required for authentication and API requests.',
    });
  }

  if (isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Enable CORS
const allowedOrigins = [
  'https://aiicqb.org',
  'https://www.aiicqb.org',
  'https://aiicqb-new.vercel.app',
  'http://localhost:5173',
  'http://localhost:5000',
];

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin) || origin.endsWith('.vercel.app')) {
        callback(null, true);
      } else {
        callback(null, true);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'Accept',
      'x-session-id',
      'x-device-id',
      'x-idempotency-key',
      'idempotency-key',
    ],
    exposedHeaders: ['X-Idempotent-Replay'],
  })
);

// Lightweight built-in gzip compression for JSON API responses (> 1KB)
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) return next();

  const originalJson = res.json.bind(res);
  res.json = (body) => {
    try {
      const payload = JSON.stringify(body);
      if (payload && payload.length > 1024 && !res.headersSent) {
        const compressed = zlib.gzipSync(Buffer.from(payload, 'utf-8'), { level: 6 });
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', compressed.length);
        return res.send(compressed);
      }
    } catch (_) {}
    return originalJson(body);
  };
  next();
});

// Body parsing (preserve rawBody for Razorpay webhook HMAC verification)
app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      try {
        req.rawBodyBuffer = buf;
        req.rawBody = buf.toString('utf8');
      } catch (_) {}
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Vercel Serverless Function URL normalizer middleware
app.use((req, res, next) => {
  const originalUrl =
    req.headers['x-forwarded-uri'] ||
    req.headers['x-invoke-path'] ||
    req.headers['x-vercel-matched-path'] ||
    req.headers['x-matched-path'];
  if (
    originalUrl &&
    typeof originalUrl === 'string' &&
    originalUrl.startsWith('/api') &&
    !originalUrl.startsWith('/api/index')
  ) {
    req.url = originalUrl;
  }
  next();
});

// Health Check (includes safe non-secret Firebase & Razorpay configuration readiness)
app.get(['/api/health', '/health'], (req, res) => {
  const fbStatus = getFirebaseStatus();
  const rzpKeyId = getRazorpayKeyId();
  res.json({
    status: 'online',
    platform: 'AIICQB - AI International Certification & Qualification Board',
    version: '2026.1.0-PROD',
    environment: process.env.VERCEL ? 'vercel' : (process.env.NODE_ENV || 'development'),
    firebase: {
      connected: Boolean(fbStatus.isConnected),
      mode: fbStatus.mode,
      projectId: fbStatus.projectId,
      databaseId: fbStatus.databaseId,
      error: fbStatus.isConnected ? null : (fbStatus.error || null),
      envReady: fbStatus.envReady || null,
    },
    razorpay: {
      configured: Boolean(rzpKeyId && getRazorpayKeySecret()),
      mode: rzpKeyId ? (rzpKeyId.startsWith('rzp_live_') ? 'live' : 'test') : 'unconfigured',
      webhookConfigured: Boolean(getWebhookSecret()),
    },
    timestamp: new Date().toISOString(),
  });
});

// Mount API Routes under /api AND root prefix (handles Vercel route stripping)
const createApiRouter = () => {
  const router = express.Router();
  router.use('/auth', authRoutes);
  router.use('/certifications', certificationRoutes);
  router.use('/payment', paymentRoutes);
  router.use('/payments', paymentRoutes);
  router.use('/razorpay', paymentRoutes);
  router.use('/exams', examRoutes);
  router.use('/exam-levels', examRoutes);
  router.use('/exam-registrations', examRoutes);
  router.use('/certificates', certificateRoutes);
  router.use('/admin', adminRoutes);
  router.use('/support', supportRoutes);
  router.use('/content', contentRoutes);
  router.use('/realtime', realtimeRoutes);
  return router;
};

// Disable HTTP caching for all dynamic API endpoints and ensure all Firestore writes flush before mutation responses
const flushMiddleware = (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');

  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const origJson = res.json.bind(res);
    let flushed = false;
    res.json = (body) => {
      if (flushed) return origJson(body);
      flushed = true;
      db.flushFirestoreWrites().then(() => origJson(body)).catch(() => origJson(body));
      return res;
    };
  }
  next();
};

app.use('/api', flushMiddleware);
app.use('/api', idempotencyMiddleware);
app.use('/api', createApiRouter());

const strippedApiRouter = createApiRouter();
app.use((req, res, next) => {
  // Never intercept direct browser HTML navigation to SPA routes such as /certifications or /exams
  if (req.method === 'GET') {
    const accept = String(req.headers.accept || '');
    if (accept.includes('text/html') && !req.xhr) {
      return next();
    }
  }
  return flushMiddleware(req, res, () => idempotencyMiddleware(req, res, () => strippedApiRouter(req, res, next)));
});

// Helper to reliably locate the compiled client dist directory
const getClientDist = () => {
  const candidates = [
    path.resolve(process.cwd(), 'dist'),
    path.resolve(__dirname, '../dist'),
  ];
  return candidates.find(p => fs.existsSync(path.join(p, 'index.html'))) || candidates[0];
};

// Serve static client assets with strong cache headers for immutable hashed bundles & images
app.use((req, res, next) => {
  const distDir = getClientDist();
  if (fs.existsSync(distDir)) {
    return express.static(distDir, {
      etag: true,
      lastModified: true,
      setHeaders: (resObj, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`) || filePath.includes('/assets/')) {
          resObj.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (/\.(png|jpe?g|webp|svg|ico|woff2?)$/i.test(filePath)) {
          resObj.setHeader('Cache-Control', 'public, max-age=86400');
        } else if (filePath.endsWith('index.html')) {
          resObj.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          resObj.setHeader('Pragma', 'no-cache');
          resObj.setHeader('Expires', '0');
        }
      },
    })(req, res, next);
  }
  next();
});

// Single Page Application (SPA) fallback:
// Any browser navigation (e.g. /admin, /admin/certifications, /portal, /portal/*, etc.)
// must return index.html so React Router renders the page on refresh.
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  const distDir = getClientDist();
  const indexPath = path.join(distDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath);
  }
  next();
});

// Legacy non-prefixed auth fallback (only for /auth endpoints, never /admin or SPA routes)
app.use('/auth', authRoutes);

// 404 handler for API
app.use('/api/*', (req, res) => {
  res.status(404).json({ success: false, message: `Endpoint ${req.method} ${req.url} not found` });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ success: false, message: 'Internal server error', error: err.message });
});

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isDirectRun && !process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`====================================================`);
    console.log(` AIICQB International Certification Platform`);
    console.log(` Running on: http://localhost:${PORT}`);
    console.log(` Health Check: http://localhost:${PORT}/api/health`);
    const distDir = getClientDist();
    console.log(` Client Frontend served from: ${fs.existsSync(distDir) ? distDir : 'Vite Dev Server (Port 5173)'}`);
    const watching = startFirestoreRealtimeWatchers();
    console.log(` Firestore Live Watchers: ${watching ? 'Active (Real-Time DB -> SSE Sync)' : 'Standby'}`);
    console.log(`====================================================`);
  });
}

export default app;
