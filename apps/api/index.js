require('dotenv').config();
const express = require('express');
const cors = require('cors');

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

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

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
  res.status(err.status || 500).json({
    error: err.message || 'Internal Server Error'
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Cloud API Server is running on http://localhost:${PORT}`);
  });
}

module.exports = app;
