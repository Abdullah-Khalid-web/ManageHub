const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');

// ================= LOGIN / LOGOUT =================
router.get('/login', (req, res) => {
  // Agar user pehle se logged in hai
  if (req.session?.userId) {
    const role = String(req.session.roleName || '')
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    
    // Agar Super Admin hai, toh admin dashboard par bhejo
    if (role === 'super admin' || role === 'superadmin') {
      return res.redirect('/admin/dashboard');
    }
    // Agar normal user hai, toh dashboard par bhejo
    return res.redirect('/dashboard');
  }
  
  // Agar logged in nahi hai, toh login page dikhao
  res.render('auth/login', { 
    title: 'Login | ManageHub', 
    error: null, 
    success: req.query.success || null 
  });
});

router.post('/login', authController.login);
router.get('/logout', authController.logout);

// ================= FORGOT PASSWORD =================
router.get('/forgot-password', authController.showForgotPassword);
router.post('/forgot-password', authController.forgotPassword);

// ================= RESET PASSWORD =================
router.get('/reset-password/:token', authController.showResetPassword);
router.post('/reset-password/:token', authController.resetPassword);

module.exports = router;