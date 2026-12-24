const express = require('express');
const router = express.Router();
const dashboardController = require('../controllers/dashboardController');

// Middleware to protect routes
function isAuthenticated(req, res, next) {
  if (!req.session?.userId) return res.redirect('/login');
  next();
}

// Dashboard page
router.get('/dashboard', isAuthenticated, (req, res) => {
  // Get shop data from res.locals (already set by middleware)
  const shop = res.locals.shop || {
    name: 'Manage Hub',
    logo: null,
    phone: '+92 000000000',
    address: 'NextGenTech Solution, Quetta, Pakistan',
    email: 'NextGenTechSolution@gmail.com',
    currency: 'PKR',
    primary_color: '#007bff',
    secondary_color: '#6c757d'
  };

  // Get user data from session/res.locals
  const user = {
    username: req.session.username || 'User',
    name: res.locals.user?.username || req.session.username || 'User'
  };

  res.render('dashboard', {
    title: 'Dashboard',
    user: user,
    shop: shop
  });
});

// API routes for dashboard data
router.get('/api/dashboard/stats', isAuthenticated, dashboardController.getStats);
router.get('/api/dashboard/recent-sales', isAuthenticated, dashboardController.getRecentSales);
router.get('/api/dashboard/low-stock', isAuthenticated, dashboardController.getLowStock);
router.get('/api/dashboard/sales-graph', isAuthenticated, dashboardController.getSalesGraph);
router.get('/api/dashboard/daily-summary', isAuthenticated, dashboardController.getDailySummary);
router.get('/api/dashboard/activity', isAuthenticated, dashboardController.getActivity);
router.get('/api/dashboard/subscription-notice', isAuthenticated, dashboardController.getSubscriptionNotice);
router.get('/api/dashboard/business-suggestions', isAuthenticated, dashboardController.getBusinessSuggestions);
router.post('/api/dashboard/reorder', isAuthenticated, dashboardController.reorderProduct);

// Top products by quantity sold — last N days
router.get('/api/dashboard/top-products', async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 7;
    const limit = parseInt(req.query.limit) || 8;
    const [rows] = await pool.execute(`
      SELECT p.name, SUM(bi.quantity) as total_qty
      FROM bill_items bi
      JOIN products p ON bi.product_id = p.id
      JOIN bills b ON bi.bill_id = b.id
      WHERE bi.shop_id = ? AND bi.type = 'sale'
        AND b.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
      GROUP BY p.id, p.name
      ORDER BY total_qty DESC
      LIMIT ?
    `, [req.session.shopId, days, limit]);
    res.json(rows);
  } catch (err) {
    console.error('top-products:', err);
    res.json([]);
  }
});

// Top categories — last N days
router.get('/api/dashboard/top-categories', async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 7;
    const limit = parseInt(req.query.limit) || 8;
    const [rows] = await pool.execute(`
      SELECT COALESCE(p.category, 'Uncategorized') as category,
             SUM(bi.quantity) as total_qty
      FROM bill_items bi
      JOIN products p ON bi.product_id = p.id
      JOIN bills b ON bi.bill_id = b.id
      WHERE bi.shop_id = ? AND bi.type = 'sale'
        AND b.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
      GROUP BY p.category
      ORDER BY total_qty DESC
      LIMIT ?
    `, [req.session.shopId, days, limit]);
    res.json(rows);
  } catch (err) {
    console.error('top-categories:', err);
    res.json([]);
  }
});

// Payment method breakdown — last N days
router.get('/api/dashboard/payment-breakdown', async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 7;
    const [rows] = await pool.execute(`
      SELECT COALESCE(payment_method, 'cash') as label,
             COUNT(*) as count,
             SUM(total_amount) as total
      FROM bills
      WHERE shop_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
      GROUP BY payment_method
    `, [req.session.shopId, days]);
    res.json(rows);
  } catch (err) {
    console.error('payment-breakdown:', err);
    res.json([]);
  }
});

// Expense category breakdown — last N days
router.get('/api/dashboard/expense-breakdown', async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 7;
    const [rows] = await pool.execute(`
      SELECT category as label, SUM(amount) as total
      FROM expenses
      WHERE shop_id = ? AND expense_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
      GROUP BY category
      ORDER BY total DESC
      LIMIT 8
    `, [req.session.shopId, days]);
    res.json(rows);
  } catch (err) {
    console.error('expense-breakdown:', err);
    res.json([]);
  }
});

// Recent returns
router.get('/api/dashboard/recent-returns', async (req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT b.id, b.bill_number, b.customer_name,
             b.total_amount, b.created_at as createdAt
      FROM bills b
      WHERE b.shop_id = ?
        AND EXISTS (SELECT 1 FROM bill_items bi WHERE bi.bill_id = b.id AND bi.type = 'return')
      ORDER BY b.created_at DESC
      LIMIT 10
    `, [req.session.shopId]);
    res.json(rows);
  } catch (err) {
    console.error('recent-returns:', err);
    res.json([]);
  }
});
module.exports = router;
