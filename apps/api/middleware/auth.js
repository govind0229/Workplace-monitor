const jwt = require('jsonwebtoken');
const prisma = require('../lib/prisma');

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is not set. Refusing to start with a default signing key.');
}
const JWT_SECRET = process.env.JWT_SECRET;

/**
 * Authentication middleware. Accepts signed JWTs only.
 * Unsigned base64 payloads are deliberately rejected: they can be forged by anyone.
 */
async function authenticate(req, res, next) {
  try {
    let authHeader = req.headers.authorization;
    if (!authHeader && req.headers['x-access-token']) {
      authHeader = req.headers['x-access-token'];
    }

    if (!authHeader) {
      return res.status(401).json({ error: 'Authorization header missing' });
    }

    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : authHeader.trim();

    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired authentication token' });
    }

    const userId = decoded.id || decoded.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Invalid token payload: user id missing' });
    }

    const user = await prisma.user.findUnique({
      where: { id: String(userId) },
      include: { company: true }
    });

    if (!user) {
      return res.status(401).json({ error: 'User not found or inactive' });
    }

    if (user.status === 'inactive') {
      return res.status(403).json({ error: 'This account has been deactivated' });
    }

    req.user = user;
    req.companyId = user.companyId;
    next();
  } catch (err) {
    console.error('[Auth Middleware Error]', err);
    return res.status(500).json({ error: 'Internal authentication error' });
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: Insufficient privileges' });
    }
    next();
  };
}

module.exports = {
  authenticate,
  requireRole,
  JWT_SECRET
};
