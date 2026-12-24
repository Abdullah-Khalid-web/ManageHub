const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const { pool } = require('../db');
const bcrypt = require('bcryptjs');

// Middleware: Check if user is logged in AND is a Super Admin
const requireSuperAdmin = async (req, res, next) => {
  if (!req.session || !req.session.userId) {
    return res.redirect('/login'); 
  }
  
  try {
    const [users] = await pool.execute(
      `SELECT r.role_name FROM users u 
       JOIN roles r ON u.role_id = r.id 
       WHERE u.id = ? LIMIT 1`, 
      [req.session.userId]
    );

    const roleName = String(users[0]?.role_name || '')
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (users.length && roleName === 'super admin') {
      next();
    } else {
      res.status(403).send('Access Denied. Only Super Admins can view this page.');
    }
  } catch (err) {
    console.error('Admin Auth Error:', err);
    res.redirect('/login');
  }
};

router.use(requireSuperAdmin);

// ============================================================
// --- Admin Views ---
// ============================================================

// Dashboard
router.get('/dashboard', adminController.getDashboard);

// Shops Management
router.get('/shops', adminController.getShops);
router.get('/shops/:id', adminController.getShopDetails);

// Users Management
router.get('/users', adminController.getUsers);

// Feedback Management
router.get('/feedback', adminController.getAdminFeedback);

// Roles & Permissions
router.get('/roles', adminController.getRoles);

// Subscriptions & Payments
router.get('/active-subscriptions', adminController.getActiveSubscriptions);
router.get('/pending-payments', adminController.getPendingPayments);

// Business Types & Modules
router.get('/business-types', adminController.getBusinessTypes);

// Plans Management
router.get('/plans', adminController.getPlans);


// ============================================================
// --- Admin APIs ---
// ============================================================

// Verify Payment
router.post('/api/verify-payment', express.json(), adminController.verifyPayment);

// Update Shop Status
router.put('/api/shops/:id/status', express.json(), async (req, res) => {
  try {
    const { status } = req.body;
    if (!['active', 'inactive', 'suspended'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    await pool.execute(`UPDATE shops SET status = ?, updated_at = NOW() WHERE id = ?`, [status, req.params.id]);
    res.json({ success: true, message: `Shop status updated to ${status}` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Extend Subscription
router.post('/api/shops/:id/extend-subscription', express.json(), async (req, res) => {
  try {
    const { days, reason } = req.body;
    if (!days || days <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid days' });
    }

    const [subs] = await pool.execute(
      `SELECT id, ends_at FROM subscriptions WHERE shop_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
      [req.params.id]
    );

    if (!subs.length) {
      return res.status(400).json({ success: false, message: 'No active subscription' });
    }

    const sub = subs[0];
    const newEnd = new Date(sub.ends_at);
    newEnd.setDate(newEnd.getDate() + parseInt(days));

    await pool.execute(`UPDATE subscriptions SET ends_at = ?, updated_at = NOW() WHERE id = ?`, [newEnd, sub.id]);
    await pool.execute(`UPDATE shops SET status = 'active', updated_at = NOW() WHERE id = ?`, [req.params.id]);

    res.json({ success: true, message: `Subscription extended by ${days} days` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Update User Status
router.put('/api/users/:id/status', express.json(), async (req, res) => {
  try {
    const { status } = req.body;
    if (!['active', 'inactive'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    await pool.execute(`UPDATE users SET status = ?, updated_at = NOW() WHERE id = ?`, [status, req.params.id]);
    res.json({ success: true, message: `User status updated to ${status}` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Update Feedback Status
router.put('/api/feedback/:id/status', express.json(), async (req, res) => {
  try {
    const { status } = req.body;
    if (!['new', 'read', 'replied', 'resolved'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    await pool.execute(`UPDATE feedback SET status = ?, updated_at = NOW() WHERE id = ?`, [status, req.params.id]);
    res.json({ success: true, message: `Feedback status updated to ${status}` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Update Feedback Notes
router.put('/api/feedback/:id/notes', express.json(), async (req, res) => {
  try {
    const { notes } = req.body;
    await pool.execute(`UPDATE feedback SET admin_notes = ?, status = 'replied', updated_at = NOW() WHERE id = ?`, [notes, req.params.id]);
    res.json({ success: true, message: 'Notes updated successfully' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Toggle Feedback Featured
router.put('/api/feedback/:id/toggle-featured', express.json(), async (req, res) => {
  try {
    const { featured } = req.body;
    await pool.execute(`UPDATE feedback SET show_on_website = ?, updated_at = NOW() WHERE id = ?`, [featured ? 1 : 0, req.params.id]);
    res.json({ success: true, message: featured ? 'Feedback will now show on the website' : 'Feedback removed from the website' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Update Role Permissions
router.put('/api/roles/:id/permissions', express.json(), async (req, res) => {
  const roleId = req.params.id;
  let { permission_ids } = req.body;
  permission_ids = Array.isArray(permission_ids) ? permission_ids : [];

  const conn = await pool.getConnection();
  try {
    const [roleRows] = await conn.execute(
      'SELECT role_name FROM roles WHERE id = ?',
      [roleId]
    );

    if (roleRows.length === 0) {
      conn.release();
      return res.status(404).json({ success: false, message: 'Role not found' });
    }

    if (roleRows[0].role_name === 'Super Admin') {
      conn.release();
      return res.status(400).json({ success: false, message: 'Super Admin always has full access and cannot be edited' });
    }

    await conn.beginTransaction();

    await conn.execute(
      'DELETE FROM role_permissions WHERE role_id = ?',
      [roleId]
    );

    for (const permissionId of permission_ids) {
      await conn.execute(
        `INSERT INTO role_permissions (id, role_id, permission_id, created_at)
         VALUES (UUID(), ?, ?, NOW())`,
        [roleId, permissionId]
      );
    }

    await conn.commit();
    res.json({ success: true, message: `Permissions updated for ${roleRows[0].role_name}` });
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    console.error('Error updating role permissions:', err);
    res.status(500).json({ success: false, message: 'Failed to update permissions: ' + err.message });
  } finally {
    conn.release();
  }
});

module.exports = router;