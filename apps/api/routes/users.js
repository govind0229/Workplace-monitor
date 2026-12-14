const express = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../lib/prisma');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// All user/agent management is admin-scoped to the caller's own company.
router.use(authenticate, requireRole('ADMIN', 'MANAGER'));

const PUBLIC_FIELDS = {
  id: true, email: true, name: true, role: true, status: true,
  avatarUrl: true, lastSeen: true, createdAt: true, companyId: true
};

const ROLE_RANK = { EMPLOYEE: 1, MANAGER: 2, ADMIN: 3 };

function canManage(actor, target) {
  // ADMIN manages anyone in the company; MANAGER only EMPLOYEE-level accounts.
  if (actor.role === 'ADMIN') return true;
  return (ROLE_RANK[target.role] || 0) < ROLE_RANK.MANAGER;
}

// GET /api/admin/users — list users in own org
router.get('/', async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      where: { companyId: req.user.companyId },
      select: PUBLIC_FIELDS,
      orderBy: { createdAt: 'asc' }
    });
    res.json({ users });
  } catch (err) {
    console.error('[Users List Error]', err);
    res.status(500).json({ error: 'Failed to list users' });
  }
});

// POST /api/admin/users — create a new user/agent
router.post('/', async (req, res) => {
  try {
    const { name, email, password, role, avatarUrl } = req.body;
    if (!name || !email || !password || !role) {
      return res.status(400).json({ error: 'name, email, password and role are required' });
    }
    if (!EMAIL_RE.test(String(email))) {
      return res.status(400).json({ error: 'Invalid email address' });
    }
    const allowedRoles = req.user.role === 'ADMIN'
      ? ['ADMIN', 'MANAGER', 'EMPLOYEE']
      : ['EMPLOYEE'];
    if (!allowedRoles.includes(role)) {
      return res.status(403).json({ error: `Your role cannot create ${role} accounts` });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    const normalizedEmail = String(email).toLowerCase().trim();
    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      return res.status(409).json({ error: 'User with this email already exists' });
    }
    const hashed = await bcrypt.hash(String(password), 10);
    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        password: hashed,
        name: String(name).trim(),
        role,
        companyId: req.user.companyId,
        status: 'active',
        avatarUrl: avatarUrl || null
      },
      select: PUBLIC_FIELDS
    });
    res.status(201).json({ user });
  } catch (err) {
    console.error('[Users Create Error]', err);
    res.status(500).json({ error: err.message || 'Failed to create user' });
  }
});

async function loadTarget(req, res) {
  const user = await prisma.user.findUnique({
    where: { id: req.params.id },
    include: { company: true }
  });
  if (!user || user.companyId !== req.user.companyId) {
    res.status(404).json({ error: 'User not found in your organization' });
    return null;
  }
  if (!canManage(req.user, user)) {
    res.status(403).json({ error: 'You cannot manage this user' });
    return null;
  }
  return user;
}

// PUT /api/admin/users/:id — modify name / role / avatar / active-inactive
router.put('/:id', async (req, res) => {
  try {
    const target = await loadTarget(req, res);
    if (!target) return;

    const { name, role, avatarUrl, status } = req.body;
    const data = {};

    if (name !== undefined) {
      if (!String(name).trim()) {
        return res.status(400).json({ error: 'Name cannot be empty' });
      }
      data.name = String(name).trim();
    }
    if (role !== undefined && role !== target.role) {
      if (req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Only admins can change roles' });
      }
      if (!['ADMIN', 'MANAGER', 'EMPLOYEE'].includes(role)) {
        return res.status(400).json({ error: 'Invalid role' });
      }
      if (target.id === req.user.id) {
        return res.status(400).json({ error: 'You cannot change your own role' });
      }
      data.role = role;
    }
    if (avatarUrl !== undefined) {
      data.avatarUrl = avatarUrl || null;
    }
    if (status !== undefined) {
      if (!['active', 'inactive'].includes(status)) {
        return res.status(400).json({ error: "status must be 'active' or 'inactive'" });
      }
      if (target.id === req.user.id) {
        return res.status(400).json({ error: 'You cannot deactivate your own account' });
      }
      data.status = status;
      // Deactivating immediately ends any live presence shown on dashboards.
      if (status === 'inactive') data.lastSeen = null;
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({ error: 'Nothing to update' });
    }

    const user = await prisma.user.update({
      where: { id: target.id },
      data,
      select: PUBLIC_FIELDS
    });
    res.json({ user });
  } catch (err) {
    console.error('[Users Update Error]', err);
    res.status(500).json({ error: err.message || 'Failed to update user' });
  }
});

// PUT /api/admin/users/:id/password — reset password
router.put('/:id/password', async (req, res) => {
  try {
    const target = await loadTarget(req, res);
    if (!target) return;

    const { newPassword } = req.body;
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'newPassword must be at least 8 characters' });
    }
    const hashed = await bcrypt.hash(String(newPassword), 10);
    await prisma.user.update({
      where: { id: target.id },
      data: { password: hashed }
    });
    res.json({ message: 'Password reset successfully' });
  } catch (err) {
    console.error('[Users Reset Password Error]', err);
    res.status(500).json({ error: err.message || 'Failed to reset password' });
  }
});

// DELETE /api/admin/users/:id — remove user from org
router.delete('/:id', async (req, res) => {
  try {
    const target = await loadTarget(req, res);
    if (!target) return;
    if (target.id === req.user.id) {
      return res.status(400).json({ error: 'You cannot delete your own account' });
    }
    await prisma.user.delete({ where: { id: target.id } });
    res.json({ message: 'User deleted' });
  } catch (err) {
    console.error('[Users Delete Error]', err);
    res.status(500).json({ error: err.message || 'Failed to delete user' });
  }
});

module.exports = router;
