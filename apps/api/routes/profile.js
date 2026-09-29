const express = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../lib/prisma');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

/**
 * PUT /api/profile
 * Lets the signed-in user update their own avatar, display name, or password.
 */
router.put('/', authenticate, async (req, res) => {
  try {
    const { avatar_url, avatarUrl, name, password } = req.body || {};
    const data = {};

    const avatar = avatarUrl !== undefined ? avatarUrl : avatar_url;
    if (avatar !== undefined) {
      data.avatarUrl = avatar ? String(avatar) : null;
    }
    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) return res.status(400).json({ error: 'Name cannot be empty' });
      data.name = trimmed;
    }
    if (password !== undefined && password !== null && password !== '') {
      if (String(password).length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters' });
      }
      data.password = await bcrypt.hash(String(password), 10);
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({ error: 'Nothing to update' });
    }

    const user = await prisma.user.update({
      where: { id: req.user.id },
      data,
      select: { id: true, email: true, name: true, role: true, avatarUrl: true, companyId: true }
    });

    res.json({ success: true, user });
  } catch (err) {
    console.error('[Profile PUT Error]', err);
    res.status(500).json({ error: err.message || 'Failed to update profile' });
  }
});

module.exports = router;
