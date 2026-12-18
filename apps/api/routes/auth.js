const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const prisma = require('../lib/prisma');
const { authenticate, JWT_SECRET } = require('../middleware/auth');

const router = express.Router();

// Helper to generate tokens
function generateTokens(user) {
  const payload = {
    id: user.id,
    email: user.email,
    role: user.role,
    companyId: user.companyId
  };

  const accessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: '30d' });
  const agentToken = jwt.sign(payload, JWT_SECRET, { expiresIn: '90d' });

  return { token: accessToken, agentToken };
}

// POST /register
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Computed with the same bcrypt lib so prefix/variant behavior can't diverge
const DUMMY_HASH = bcrypt.hashSync('never-a-real-password', 10);

router.post('/register', async (req, res) => {
  try {
    const { companyName, name, email, password } = req.body;

    if (!companyName || !name || !email || !password) {
      return res.status(400).json({ error: 'companyName, name, email, and password are required' });
    }
    if (!EMAIL_RE.test(String(email))) {
      return res.status(400).json({ error: 'Invalid email address' });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    if (String(companyName).trim().length < 2) {
      return res.status(400).json({ error: 'Company name must be at least 2 characters' });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() }
    });

    if (existingUser) {
      return res.status(409).json({ error: 'User with this email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    // Create Company, Policy, and Admin User in a transaction
    const result = await prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: {
          name: companyName.trim(),
          policy: {
            create: {
              breakIntervalMinutes: 30,
              enforceScreenLock: 1,
              activeHoursStart: '09:00',
              activeHoursEnd: '18:00'
            }
          }
        }
      });

      const user = await tx.user.create({
        data: {
          email: email.toLowerCase().trim(),
          password: hashedPassword,
          name: name.trim(),
          role: 'ADMIN',
          companyId: company.id,
          status: 'active'
        },
        include: {
          company: true
        }
      });

      return { company, user };
    });

    const { token, agentToken } = generateTokens(result.user);

    res.status(201).json({
      message: 'Company and admin account created successfully',
      token,
      agentToken,
      user: {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
        role: result.user.role,
        companyId: result.user.companyId,
        companyName: result.company.name,
        avatarUrl: result.user.avatarUrl || null
      }
    });
  } catch (err) {
    console.error('[Auth Register Error]', err);
    res.status(500).json({ error: 'Failed to register account' });
  }
});

// POST /login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    if (!EMAIL_RE.test(String(email))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: { company: true }
    });

    // Always run a bcrypt compare so unknown emails can't be told apart by response time
    const isMatch = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (user.status === 'inactive') {
      return res.status(403).json({ error: 'This account has been deactivated by an administrator' });
    }

    // Update status and lastSeen
    await prisma.user.update({
      where: { id: user.id },
      data: {
        status: 'active',
        lastSeen: new Date()
      }
    });

    const { token, agentToken } = generateTokens(user);

    res.json({
      token,
      agentToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        companyId: user.companyId,
        companyName: user.company ? user.company.name : '',
        avatarUrl: user.avatarUrl || null
      }
    });
  } catch (err) {
    console.error('[Auth Login Error]', err);
    res.status(500).json({ error: 'Failed to log in' });
  }
});

// GET /me
router.get('/me', authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        status: true,
        avatarUrl: true,
        companyId: true,
        company: {
          select: {
            id: true,
            name: true,
            officeWifiSsid: true,
            officeLatitude: true,
            officeLongitude: true,
            officeGeofenceRadius: true
          }
        },
        lastSeen: true,
        createdAt: true
      }
    });

    res.json({ user });
  } catch (err) {
    console.error('[Auth /me Error]', err);
    res.status(500).json({ error: 'Failed to fetch user profile' });
  }
});

module.exports = router;
