const { pool } = require('../db');

/* ============================================================
   1. DASHBOARD
   ============================================================ */
exports.getDashboard = async (req, res) => {
  try {
    // 1. Basic Stats
    const [shops] = await pool.execute(`
      SELECT 
        COUNT(*) as totalShops,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as activeShops,
        SUM(CASE WHEN status = 'pending_setup' THEN 1 ELSE 0 END) as pendingShops,
        SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) as blockedShops
      FROM shops
    `);

    const [subscriptions] = await pool.execute(`
      SELECT 
        COUNT(*) as totalSubscriptions,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as activeSubscriptions,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pendingSubscriptions,
        SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) as expiredSubscriptions
      FROM subscriptions
    `);

    // 2. Recent Shops
    const [recentShops] = await pool.execute(`
      SELECT s.id, s.name, s.email, s.status, s.created_at,
             sub.plan_name_snapshot as plan_name
      FROM shops s
      LEFT JOIN subscriptions sub ON s.id = sub.shop_id
      ORDER BY s.created_at DESC
      LIMIT 5
    `);

    // 3. Pending Invoices
    const [pendingInvoices] = await pool.execute(`
      SELECT inv.id, inv.invoice_number, inv.total, inv.currency, inv.provider_reference,
             s.name as shop_name, s.id as shop_id, sub.plan_name_snapshot as plan_name
      FROM subscription_invoices inv
      JOIN shops s ON inv.shop_id = s.id
      LEFT JOIN subscriptions sub ON inv.subscription_id = sub.id
      WHERE inv.status = 'pending'
      ORDER BY inv.created_at DESC
      LIMIT 10
    `);

    // 4. Total Revenue (Paid Invoices)
    const [[revenue]] = await pool.execute(`
      SELECT 
        COALESCE(SUM(total), 0) as total_revenue,
        COALESCE(SUM(CASE WHEN MONTH(created_at) = MONTH(CURDATE()) AND YEAR(created_at) = YEAR(CURDATE()) THEN total ELSE 0 END), 0) as month_revenue,
        COALESCE(SUM(CASE WHEN YEAR(created_at) = YEAR(CURDATE()) THEN total ELSE 0 END), 0) as year_revenue
      FROM subscription_invoices
      WHERE status = 'paid'
    `);

    // 5. Monthly Revenue (Last 6 months for chart)
    const [monthlyRevenue] = await pool.execute(`
      SELECT 
        DATE_FORMAT(created_at, '%b %Y') as month,
        COALESCE(SUM(total), 0) as revenue
      FROM subscription_invoices
      WHERE status = 'paid' 
      AND created_at >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
      GROUP BY DATE_FORMAT(created_at, '%Y-%m')
      ORDER BY created_at ASC
    `);

    // 6. Popular Plans (Most subscribed)
    const [popularPlans] = await pool.execute(`
      SELECT plan_name_snapshot as plan_name, COUNT(*) as count
      FROM subscriptions
      WHERE status = 'active'
      GROUP BY plan_name_snapshot
      ORDER BY count DESC
    `);

    // 7. Subscription Growth (Last 6 months)
    const [subscriptionGrowth] = await pool.execute(`
      SELECT 
        DATE_FORMAT(created_at, '%b %Y') as month,
        COUNT(*) as count
      FROM subscriptions
      WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
      GROUP BY DATE_FORMAT(created_at, '%Y-%m')
      ORDER BY created_at ASC
    `);

    const adminInfo = {
      username: req.session.username || 'Super Admin',
      email: req.session.userEmail || '',
      role: 'Super Admin'
    };
    res.locals.admin = adminInfo;

    res.render('admin/dashboard', {
      title: 'Admin Dashboard',
      stats: shops[0],
      subscriptionStats: subscriptions[0],
      recentShops,
      pendingInvoices,
      revenue: revenue || { total_revenue: 0, month_revenue: 0, year_revenue: 0 },
      monthlyRevenue: monthlyRevenue || [],
      popularPlans: popularPlans || [],
      subscriptionGrowth: subscriptionGrowth || [],
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Admin Dashboard Error:', err);
    res.status(500).send('Failed to load dashboard: ' + err.message);
  }
};

/* ============================================================
   2. SHOPS MANAGEMENT (FIXED - Only one version)
   ============================================================ */
exports.getShops = async (req, res) => {
  try {
    const { status, search } = req.query;
    let query = `
      SELECT s.id, s.name, s.email, s.phone, s.status, s.created_at,
             sub.plan_name_snapshot as plan_name, 
             sub.ends_at as expires_at, 
             sub.status as subscription_status,
             (SELECT COUNT(*) FROM users u WHERE u.shop_id = s.id AND u.status = 'active') as user_count,
             (SELECT COUNT(*) FROM products p WHERE p.shop_id = s.id) as product_count
      FROM shops s
      LEFT JOIN (
          SELECT * FROM subscriptions ORDER BY created_at DESC
      ) sub ON s.id = sub.shop_id
      WHERE 1=1
    `;
    const params = [];
    if (status && status !== 'all') { query += ' AND s.status = ?'; params.push(status); }
    if (search) { query += ' AND (s.name LIKE ? OR s.email LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
    query += ' ORDER BY s.created_at DESC';

    const [shops] = await pool.execute(query, params);

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/shops', {
      title: 'Manage Shops',
      shops,
      currentStatus: status || 'all',
      searchQuery: search || '',
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Shops Error:', err);
    res.status(500).send('Failed to load shops: ' + err.message);
  }
};

/* ============================================================
   3. SHOP DETAILS (FIXED title)
   ============================================================ */
exports.getShopDetails = async (req, res) => {
  try {
    const shopId = req.params.id;

    const [shops] = await pool.execute(`
      SELECT s.*, 
             sub.plan_name_snapshot as plan_name, 
             sub.ends_at as expires_at, 
             sub.starts_at, 
             sub.status as subscription_status
      FROM shops s
      LEFT JOIN subscriptions sub ON s.id = sub.shop_id AND sub.status = 'active'
      WHERE s.id = ?
    `, [shopId]);

    if (!shops.length) return res.status(404).send('Shop not found');
    const shop = shops[0];

    // Users
    const [users] = await pool.execute(`
      SELECT u.id, u.name, u.email, u.phone, u.status, u.created_at, r.role_name
      FROM users u
      LEFT JOIN roles r ON u.role_id = r.id
      WHERE u.shop_id = ?
      ORDER BY u.created_at DESC
    `, [shopId]);

    // Subscriptions
    const [subscriptions] = await pool.execute(`
      SELECT id, plan_name_snapshot as plan_name, billing_cycle, price_snapshot, 
             starts_at, ends_at, status, created_at
      FROM subscriptions WHERE shop_id = ? ORDER BY created_at DESC
    `, [shopId]);

    // Stats
    const [[products]] = await pool.execute('SELECT COUNT(*) as total FROM products WHERE shop_id = ?', [shopId]);
    const [[bills]] = await pool.execute('SELECT COUNT(*) as total, COALESCE(SUM(total_amount), 0) as revenue FROM bills WHERE shop_id = ?', [shopId]);

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/shop-details', {
      title: 'Shop Details', // <-- FIXED: Yahan 'Shop: Pakpet' nahi hoga
      shop,
      users,
      subscriptions,
      stats: { totalProducts: products.total, totalBills: bills.total, totalRevenue: bills.revenue },
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Shop Details Error:', err);
    res.status(500).send('Error loading details: ' + err.message);
  }
};

/* ============================================================
   4. VERIFY PAYMENT
   ============================================================ */
exports.verifyPayment = async (req, res) => {
  const { invoiceId, shopId } = req.body;
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    // 1. Invoice Paid karo
    await conn.execute(
      `UPDATE subscription_invoices SET status = 'paid', paid_at = NOW() WHERE id = ?`, 
      [invoiceId]
    );

    // 2. Subscription Active karo aur Dates calculate karo
    const [subs] = await conn.execute(
      `SELECT id, billing_cycle FROM subscriptions WHERE shop_id = ? ORDER BY created_at DESC LIMIT 1`, 
      [shopId]
    );
    
    let subscriptionId = null;
    
    if (subs.length) {
      const sub = subs[0];
      subscriptionId = sub.id;
      
      const startsAt = new Date();
      const endsAt = new Date(startsAt);
      
      if (sub.billing_cycle === 'quarterly') endsAt.setMonth(endsAt.getMonth() + 3);
      else if (sub.billing_cycle === 'yearly') endsAt.setMonth(endsAt.getMonth() + 12);
      else endsAt.setMonth(endsAt.getMonth() + 1);

      await conn.execute(
        `UPDATE subscriptions SET status = 'active', starts_at = ?, ends_at = ? WHERE id = ?`, 
        [startsAt, endsAt, sub.id]
      );
    }

    // 3. Shop Active karo
    await conn.execute(
      `UPDATE shops SET status = 'active', setup_completed_at = NOW() WHERE id = ?`, 
      [shopId]
    );

    // 4. Subscription Event Log karo
    if (subscriptionId) {
      const eventId = require('crypto').randomUUID();
      await conn.execute(
        `INSERT INTO subscription_events 
         (id, subscription_id, shop_id, event_type, metadata, created_at) 
         VALUES (?, ?, ?, 'renewed', ?, NOW())`,
        [
          eventId, 
          subscriptionId, 
          shopId, 
          JSON.stringify({ 
            action: 'Manual Payment Verification', 
            invoice_id: invoiceId,
            verified_by: req.session.username || 'Super Admin'
          })
        ]
      );
    }
    
    await conn.commit();
    res.json({ success: true, message: 'Payment verified successfully. Shop activated.' });
  } catch (err) {
    if (conn) await conn.rollback();
    console.error('❌ Verify Payment Error:', err);
    res.status(500).json({ success: false, message: err.message });
  } finally {
    if (conn) conn.release();
  }
};

/* ============================================================
   5. SUBSCRIPTIONS & PENDING PAYMENTS PAGE
   ============================================================ */
exports.getSubscriptions = async (req, res) => {
  try {
    // 1. Pending Invoices fetch karo
    const [pendingInvoices] = await pool.execute(`
      SELECT inv.id, inv.invoice_number, inv.total, inv.currency, inv.provider_reference, inv.created_at,
             s.name as shop_name, s.id as shop_id, sub.plan_name_snapshot as plan_name
      FROM subscription_invoices inv
      JOIN shops s ON inv.shop_id = s.id
      LEFT JOIN subscriptions sub ON inv.subscription_id = sub.id
      WHERE inv.status = 'pending'
      ORDER BY inv.created_at DESC
    `);

    // 2. Saare Plans fetch karo
    const [plans] = await pool.execute(`
      SELECT id, name, slug, description, price, trial_days, is_active
      FROM plans 
      WHERE is_active = 1 
      ORDER BY price ASC
    `);

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/subscriptions', {
      title: 'Subscriptions & Payments',
      pendingInvoices,
      plans,
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Subscriptions Error:', err);
    res.status(500).send('Failed to load subscriptions: ' + err.message);
  }
};

/* ============================================================
   6. ACTIVE SUBSCRIPTIONS PAGE
   ============================================================ */
exports.getActiveSubscriptions = async (req, res) => {
  try {
    const [subscriptions] = await pool.execute(`
      SELECT sub.id, sub.plan_name_snapshot as plan_name, sub.billing_cycle, 
             sub.price_snapshot, sub.currency_snapshot, sub.starts_at, sub.ends_at, sub.status,
             s.id as shop_id, s.name as shop_name, s.email as shop_email,
             DATEDIFF(sub.ends_at, CURDATE()) as days_remaining
      FROM subscriptions sub
      JOIN shops s ON sub.shop_id = s.id
      WHERE sub.status = 'active'
      ORDER BY sub.ends_at ASC
    `);

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/active-subscriptions', {
      title: 'Active Subscriptions',
      subscriptions,
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Active Subscriptions Error:', err);
    res.status(500).send('Failed to load subscriptions: ' + err.message);
  }
};

/* ============================================================
   7. PENDING PAYMENTS PAGE
   ============================================================ */
exports.getPendingPayments = async (req, res) => {
  try {
    const [pendingInvoices] = await pool.execute(`
      SELECT inv.id, inv.invoice_number, inv.total, inv.currency, inv.provider_reference, inv.created_at,
             s.name as shop_name, s.id as shop_id, sub.plan_name_snapshot as plan_name
      FROM subscription_invoices inv
      JOIN shops s ON inv.shop_id = s.id
      LEFT JOIN subscriptions sub ON inv.subscription_id = sub.id
      WHERE inv.status = 'pending'
      ORDER BY inv.created_at DESC
    `);

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/pending-payments', {
      title: 'Pending Payments',
      pendingInvoices,
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Pending Payments Error:', err);
    res.status(500).send('Failed to load payments: ' + err.message);
  }
};

/* ============================================================
   8. BUSINESS TYPES & MODULES PAGE
   ============================================================ */
exports.getBusinessTypes = async (req, res) => {
  try {
    const [businessTypes] = await pool.execute(
      `SELECT * FROM business_types ORDER BY name ASC`
    );

    const [modules] = await pool.execute(
      `SELECT * FROM modules ORDER BY name ASC`
    );

    // Mapping: business_type_modules
    const [btModules] = await pool.execute(
      `SELECT btm.business_type_id, btm.module_id 
       FROM business_type_modules btm`
    );

    // Group modules by business type
    const businessTypeModules = {};
    btModules.forEach(row => {
      if (!businessTypeModules[row.business_type_id]) {
        businessTypeModules[row.business_type_id] = [];
      }
      businessTypeModules[row.business_type_id].push(row.module_id);
    });

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/business-types', {
      title: 'Business Types & Modules',
      businessTypes,
      modules,
      businessTypeModules,
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Business Types Error:', err);
    res.status(500).send('Failed to load business types: ' + err.message);
  }
};

/* ============================================================
   9. PLANS MANAGEMENT PAGE
   ============================================================ */
exports.getPlans = async (req, res) => {
  try {
    const [plans] = await pool.execute(`
      SELECT * FROM plans ORDER BY price ASC
    `);

    // Get plan features
    const [planFeatures] = await pool.execute(`
      SELECT pf.plan_id, m.id as module_id, m.name as module_name, m.slug as module_slug, pf.enabled
      FROM plan_features pf
      JOIN modules m ON pf.module_id = m.id
    `);

    // Get plan limits
    const [planLimits] = await pool.execute(`
      SELECT plan_id, limit_key, limit_value FROM plan_limits
    `);

    // Group features by plan
    const featuresByPlan = {};
    planFeatures.forEach(pf => {
      if (!featuresByPlan[pf.plan_id]) featuresByPlan[pf.plan_id] = [];
      featuresByPlan[pf.plan_id].push(pf);
    });

    const limitsByPlan = {};
    planLimits.forEach(pl => {
      if (!limitsByPlan[pl.plan_id]) limitsByPlan[pl.plan_id] = [];
      limitsByPlan[pl.plan_id].push(pl);
    });

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/plans', {
      title: 'Plans Management',
      plans,
      featuresByPlan,
      limitsByPlan,
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Plans Error:', err);
    res.status(500).send('Failed to load plans: ' + err.message);
  }
};

/* ============================================================
   10. USERS MANAGEMENT PAGE
   ============================================================ */
exports.getUsers = async (req, res) => {
  try {
    const { shop_id, status, search } = req.query;
    let query = `
      SELECT u.id, u.name, u.email, u.phone, u.status, u.created_at,
             s.name as shop_name, s.email as shop_email,
             r.role_name
      FROM users u
      JOIN shops s ON u.shop_id = s.id
      LEFT JOIN roles r ON u.role_id = r.id
      WHERE 1=1
    `;
    const params = [];
    if (shop_id && shop_id !== 'all') { query += ' AND u.shop_id = ?'; params.push(shop_id); }
    if (status && status !== 'all') { query += ' AND u.status = ?'; params.push(status); }
    if (search) { query += ' AND (u.name LIKE ? OR u.email LIKE ? OR s.name LIKE ?)'; params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    query += ' ORDER BY u.created_at DESC';

    const [users] = await pool.execute(query, params);
    const [shops] = await pool.execute('SELECT id, name FROM shops ORDER BY name');

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/users', {
      title: 'Manage Users',
      users,
      shops,
      currentShopId: shop_id || 'all',
      currentStatus: status || 'all',
      searchQuery: search || '',
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Users Error:', err);
    res.status(500).send('Failed to load users: ' + err.message);
  }
};

/* ============================================================
   11. FEEDBACK MANAGEMENT PAGE
   ============================================================ */
exports.getAdminFeedback = async (req, res) => {
  try {
    const { status } = req.query;
    let query = `
      SELECT f.*, s.name as shop_name, s.email as shop_email
      FROM feedback f
      JOIN shops s ON f.shop_id = s.id
      WHERE 1=1
    `;
    const params = [];
    if (status && status !== 'all') { query += ' AND f.status = ?'; params.push(status); }
    query += ' ORDER BY f.created_at DESC';

    const [feedback] = await pool.execute(query, params);

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/feedback', {
      title: 'Customer Feedback',
      feedback,
      currentStatus: status || 'all',
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Admin Feedback Error:', err);
    res.status(500).send('Failed to load feedback: ' + err.message);
  }
};

/* ============================================================
   12. ROLES & PERMISSIONS PAGE
   ============================================================ */
exports.getRoles = async (req, res) => {
  try {
    const [roles] = await pool.execute(`
      SELECT id, role_name, description, status
      FROM roles
      ORDER BY CASE WHEN role_name = 'Super Admin' THEN 1 WHEN role_name = 'Admin' THEN 2 ELSE 3 END, role_name
    `);

    for (const role of roles) {
      const [[{ count }]] = await pool.execute(
        'SELECT COUNT(*) as count FROM users WHERE role_id = ?',
        [role.id]
      );
      role.userCount = count;
    }

    const [permissions] = await pool.execute(`
      SELECT id, name, slug, description, module
      FROM permissions
      WHERE status = 'active'
      ORDER BY module, name
    `);

    const permissionsByModule = {};
    permissions.forEach(perm => {
      if (!permissionsByModule[perm.module]) permissionsByModule[perm.module] = [];
      permissionsByModule[perm.module].push(perm);
    });

    const [rolePermissionRows] = await pool.execute(`SELECT role_id, permission_id FROM role_permissions`);

    const rolePermissionsMap = {};
    roles.forEach(role => { rolePermissionsMap[role.id] = []; });
    rolePermissionRows.forEach(row => {
      if (!rolePermissionsMap[row.role_id]) rolePermissionsMap[row.role_id] = [];
      rolePermissionsMap[row.role_id].push(row.permission_id);
    });

    const adminInfo = { username: req.session.username || 'Super Admin' };
    res.locals.admin = adminInfo;

    res.render('admin/roles', {
      title: 'Roles & Permissions',
      roles,
      permissionsByModule,
      rolePermissionsMap,
      admin: adminInfo
    });
  } catch (err) {
    console.error('❌ Get Roles Error:', err);
    res.status(500).send('Failed to load roles: ' + err.message);
  }
};