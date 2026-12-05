'use strict';

// Security middleware untuk API protection
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const cors = require('cors');

/**
 * Setup security middleware untuk Express app
 * @param {object} app - Express app instance
 */
function setupSecurity(app) {
  const production = process.env.NODE_ENV === 'production';
  const apiKey = String(process.env.API_KEY || '').trim();
  const corsOrigins = String(process.env.CORS_ORIGIN || 'http://localhost:3000')
    .split(',').map((origin) => origin.trim()).filter(Boolean);

  // Fail closed on deployments that bind beyond loopback: localhost is the
  // default development mode. Production must explicitly configure protection.
  const networkBound = !['127.0.0.1', '::1', 'localhost'].includes(String(process.env.HOST || '0.0.0.0').toLowerCase());
  if ((production || networkBound) && !apiKey) {
    throw new Error('API_KEY is required when the panel is network-accessible');
  }
  // Tanpa NODE_ENV=development, panel tanpa API_KEY menolak jalan: mode lokal
  // tanpa kunci hanya boleh karena sengaja dipilih, bukan karena lupa isi .env.
  if (!apiKey && process.env.NODE_ENV !== 'development') {
    throw new Error('API_KEY is required. Set NODE_ENV=development untuk mode localhost tanpa autentikasi.');
  }
  if ((production || networkBound) && apiKey.length < 32) {
    throw new Error('API_KEY must be at least 32 characters when network-accessible');
  }
  if ((production || networkBound) && process.env.DISABLE_RATE_LIMIT === '1') {
    throw new Error('DISABLE_RATE_LIMIT=1 is forbidden for network-accessible instances');
  }
  if ((production || networkBound) && (!process.env.MAIL_WEBHOOK_SECRET || process.env.MAIL_WEBHOOK_SECRET.length < 32)) {
    throw new Error('MAIL_WEBHOOK_SECRET with at least 32 characters is required for network-accessible instances');
  }
  // CORS configuration. In production, reject origins outside the explicit
  // allowlist instead of reflecting arbitrary origins or accepting '*'.
  const allowedOrigins = corsOrigins;
  if ((production || networkBound) && allowedOrigins.includes('*')) {
    throw new Error('Wildcard CORS_ORIGIN is forbidden for network-accessible instances');
  }
  app.use(helmet({
    contentSecurityPolicy: process.env.NODE_ENV === 'production',
  }));
  const corsOptions = {
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Origin not allowed by CORS'));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key'],
    credentials: !allowedOrigins.includes('*'),
  };
  app.use(cors(corsOptions));

  // Mode lokal: DISABLE_RATE_LIMIT=1 mematikan semua limiter (jangan dipakai di VPS publik)
  if (process.env.DISABLE_RATE_LIMIT === '1') {
    console.log('  [security] rate limit DIMATIKAN (DISABLE_RATE_LIMIT=1)');
    return { strictLimiter: (req, res, next) => next() };
  }

  const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.API_RATE_LIMIT || 300),
    message: { error: 'Too many requests, please try again later' },
    standardHeaders: true,
    legacyHeaders: false,
    // Farm monitor polling intensif (tiap 3 dtk) — punya limiter sendiri
    skip: (req) => req.path.startsWith('/farm/'),
  });
  app.use('/api/', globalLimiter);

  const farmLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.FARM_RATE_LIMIT || 1500),
    message: { error: 'Farm polling terlalu cepat' },
    standardHeaders: false,
    legacyHeaders: false,
  });
  app.use('/api/farm/', farmLimiter);

  const strictLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: Number(process.env.SENSITIVE_RATE_LIMIT || 30),
    message: { error: 'Too many requests to sensitive endpoint' },
  });

  return { strictLimiter };
}

/**
 * API Key authentication middleware
 * @param {object} req - Express request
 * @param {object} res - Express response
 * @param {function} next - Next middleware
 */
function requireApiKey(req, res, next) {
  // Hanya header. Kunci via query string (lama) dihapus: URL tercatat di log
  // akses, riwayat browser, dan header Referer.
  const apiKey = req.headers['x-api-key'];
  const validApiKey = process.env.API_KEY;

  // Development eksplisit boleh tanpa kunci (localhost saja). NODE_ENV lain
  // tanpa kunci = API tertutup total, bukan dibuka diam-diam.
  if (!validApiKey) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('  [security] API_KEY not set in .env, skipping validation (development only)');
      return next();
    }
    return res.status(503).json({ error: 'API authentication is not configured' });
  }

  if (!apiKey || apiKey !== validApiKey) {
    return res.status(401).json({ error: 'Invalid or missing API key' });
  }

  next();
}

/**
 * Optional API key middleware (hanya warning jika tidak ada)
 * @param {object} req - Express request
 * @param {object} res - Express response
 * @param {function} next - Next middleware
 */
function optionalApiKey(req, res, next) {
  const apiKey = req.headers['x-api-key'];
  const validApiKey = process.env.API_KEY;

  if (validApiKey && apiKey !== validApiKey) {
    console.warn('  [security] Invalid API key attempted');
  }

  req.authenticated = (apiKey === validApiKey);
  next();
}

module.exports = {
  setupSecurity,
  requireApiKey,
  optionalApiKey,
};
