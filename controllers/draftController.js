// controllers/draftController.js
const crypto = require('crypto');
const { pool } = require('../db');

const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 din

exports.saveDraft = async (req, res) => {
  try {
    const { token, currentStep, payload, email } = req.body || {};

    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({ success: false, message: 'payload required' });
    }

    const expiresAt = new Date(Date.now() + DRAFT_TTL_MS);
    const draftToken = token || crypto.randomBytes(24).toString('hex');

    // Upsert by token
    const [existing] = await pool.execute(
      'SELECT id FROM registration_drafts WHERE draft_token = ? LIMIT 1',
      [draftToken]
    );

    if (existing.length) {
      await pool.execute(
        `UPDATE registration_drafts
            SET email = ?, current_step = ?, payload = ?, expires_at = ?
          WHERE draft_token = ?`,
        [email || null, currentStep || 1, JSON.stringify(payload), expiresAt, draftToken]
      );
    } else {
      await pool.execute(
        `INSERT INTO registration_drafts
           (id, draft_token, email, current_step, payload, expires_at)
         VALUES (UUID_TO_BIN(UUID()), ?, ?, ?, ?, ?)`,
        [draftToken, email || null, currentStep || 1, JSON.stringify(payload), expiresAt]
      );
    }

    return res.json({ success: true, token: draftToken });
  } catch (err) {
    console.error('saveDraft', err);
    return res.status(500).json({ success: false, message: 'Unable to save draft' });
  }
};

exports.getDraft = async (req, res) => {
  try {
    const { token } = req.params;
    const [rows] = await pool.execute(
      `SELECT current_step, payload, email, expires_at
         FROM registration_drafts
        WHERE draft_token = ? AND expires_at > NOW()
        LIMIT 1`,
      [token]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Draft not found or expired' });

    const row = rows[0];
    return res.json({
      success: true,
      currentStep: row.current_step,
      email: row.email,
      payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
    });
  } catch (err) {
    console.error('getDraft', err);
    return res.status(500).json({ success: false, message: 'Unable to load draft' });
  }
};