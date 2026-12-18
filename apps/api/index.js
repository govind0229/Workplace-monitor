require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/auth');
const policiesRoutes = require('./routes/policies');
const syncRoutes = require('./routes/sync');
const metricsRoutes = require('./routes/metrics');
const healthRoutes = require('./routes/health');
const meRoutes = require('./routes/me');
const profileRoutes = require('./routes/profile');
const usersRoutes = require('./routes/users');

const app = express();
const PORT = process.env.PORT || 3001;

const allowedOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',')
    : ['http://localhost:3000', 'http://localhost:3002', 'app://localhost'];

// Middleware
app.use(helmet());
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ limit: '5mb', extended: true }));

// Request logging
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    if (res.statusCode >= 400) {
      console.warn(`[API] ${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
    }
  });
  next();
});

// Rate limiters
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false }));
app.use('/api/sync', rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false }));
app.use('/api/admin', rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false }));

// Root info
app.get('/', (req, res) => {
  res.json({
    name: 'Oozee Cloud API',
    status: 'online',
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
});

// API Routes
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/policies', policiesRoutes);
app.use('/api/sync', syncRoutes);
app.use('/api/admin', metricsRoutes);
app.use('/api/me', meRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/admin/users', usersRoutes);

// Centralized error handling middleware
app.use((err, req, res, next) => {
  console.error('[API Server Error]', err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    error: status < 500 ? (err.message || 'Bad request') : 'Internal server error'
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Cloud API Server is running on http://localhost:${PORT}`);
  });
}

module.exports = app;
