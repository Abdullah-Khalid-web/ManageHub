// App.js
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const cookieParser = require('cookie-parser');
const path = require('path');
const flash = require('express-flash');
const expressLayouts = require('express-ejs-layouts');
const cors = require('cors');
const { pool } = require('./db');
const RoleHelper = require('./helpers/roleHelper');
const permissionHelper = require('./helpers/permissionHelper');
const { isAuthenticated } = require('./middleware/auth');
const roleAuth = require('./middleware/roleAuth');
const { detectMobileApp, mobileReadOnly } = require('./middleware/mobileApp');
const { checkModuleAccess } = require('./middleware/entitlement');
const { sendEmail, getContactNotificationEmail } = require('./config/email');

const app = express();

/* ------------------ MIDDLEWARE ------------------ */
app.use(cors({
  origin: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : ['http://localhost:3000'],
  credentials: true,
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

/* ------------------ SESSION STORE (DB) ------------------ */
const sessionStore = new MySQLStore({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'manage_hub',
  createDatabaseTable: true,
  schema: {
    tableName: 'sessions',
    columnNames: {
      session_id: 'session_id',
      expires: 'expires',
      data: 'data'
    }
  }
});

app.use(session({
  name: 'managehub.sid',
  secret: process.env.SESSION_SECRET || 'managehub-secret',
  resave: false,
  saveUninitialized: false,
  store: sessionStore,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000
  }
}));

app.use(flash());
app.use(detectMobileApp);
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  next();
});

/* ------------------ VIEW ENGINE ------------------ */
app.use(expressLayouts);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('layout', 'layouts/layout');

/* ------------------ STATIC FILES ------------------ */
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

/* ------------------ DEFAULT GLOBALS ------------------ */
app.use((req, res, next) => {
  res.locals.roleHelper = new RoleHelper(req.session);
  res.locals.session = req.session;
  next();
});

app.use(async (req, res, next) => {
  res.locals.permissionHelper = permissionHelper;
  res.locals.permission = {
    hasPermission: async (slug) => {
      if (!req.session?.userId) return false;
      if (Array.isArray(req.userPermissionSlugs) && req.userPermissionSlugs.length) {
        return req.userPermissionSlugs.includes(slug);
      }
      return await permissionHelper.hasPermission(req.session.userId, slug);
    },
    getUserPermissions: async () => {
      if (res.locals.userPermissions) return res.locals.userPermissions;
      if (!req.session?.userId) return { list: [], byModule: {} };
      return permissionHelper.getUserPermissions(req.session.userId);
    }
  };
  res.locals.hasPermission = res.locals.permission.hasPermission;
  next();
});

app.use((req, res, next) => {
  res.locals.user = null;
  res.locals.title = 'Manage Hub';
  res.locals.shop = {
    id: null, name: 'Manage Hub', logo: null, phone: '+92 000000000',
    address: 'NextGenTech Solution, Quetta, Pakistan', email: 'NextGenTechSolution@gmail.com',
    currency: 'PKR', primary_color: '#007bff', secondary_color: '#6c757d'
  };
  res.locals.error = null;
  res.locals.success = null;
  res.locals.allowedModules = [];
  next();
});

/* ------------------ LOAD USER + SHOP + ENTITLEMENTS (FULLY FIXED) ------------------ */
app.use(async (req, res, next) => {
  try {
    if (req.session.userId) {
      const [users] = await pool.execute(
        `SELECT u.id, u.name, u.email, u.phone, u.cnic, u.status, u.profile_picture,
          u.role_id, r.role_name, u.shop_id
        FROM users u
        LEFT JOIN roles r ON u.role_id = r.id
        WHERE u.id = ? LIMIT 1`,
        [req.session.userId]
      );

      if (users.length > 0) {
        const user = users[0];
        res.locals.user = {
          id: user.id, username: user.name, name: user.name, email: user.email,
          phone: user.phone, cnic: user.cnic, role_id: user.role_id,
          roleName: user.role_name || 'No Role', shopId: user.shop_id,
          status: user.status, profile_picture: user.profile_picture
        };

        req.session.roleName = user.role_name || req.session.roleName || 'No Role';
        req.session.roleId = user.role_id || req.session.roleId;
        req.session.username = user.name;
        req.session.userEmail = user.email;
        req.session.shopId = user.shop_id;

        if (user.shop_id) {
          const [shops] = await pool.execute(
            `SELECT s.id, s.name, s.logo, s.phone, s.address, s.email, s.currency,
                    s.primary_color, s.secondary_color, s.business_type_id, bt.slug AS business_type_slug
             FROM shops s
             LEFT JOIN business_types bt ON bt.id = s.business_type_id
             WHERE s.id = ?`,
            [user.shop_id]
          );
          if (shops.length > 0) {
            const shop = shops[0];
            
            // Fix for logo path (agar pehle se uploads/shop_logos hai toh double na lage)
            let logoSrc = null;
            if (shop.logo) {
              logoSrc = shop.logo.startsWith('/uploads') ? shop.logo : 
                       (shop.logo.startsWith('uploads/') ? `/${shop.logo}` : `/uploads/shop_logos/${shop.logo}`);
            }

            res.locals.shop = {
              id: shop.id, name: shop.name || 'Manage Hub',
              logo: logoSrc,
              phone: shop.phone || '+92 000000000',
              address: shop.address || 'NextGenTech Solution, Quetta, Pakistan',
              email: shop.email || 'NextGenTechSolution@gmail.com',
              currency: shop.currency || 'PKR',
              primary_color: shop.primary_color || '#007bff',
              secondary_color: shop.secondary_color || '#6c757d',
              business_type_id: shop.business_type_id,
              business_type_slug: shop.business_type_slug
            };
          }

          // ========================================================
          // FETCH ALLOWED MODULES (Business Type + Plan Intersection)
          // ========================================================
          try {
            // 1. Get Business Type Modules
            const [btModules] = await pool.execute(
              `SELECT m.slug FROM business_type_modules btm
               JOIN modules m ON btm.module_id = m.id
               WHERE btm.business_type_id = (SELECT business_type_id FROM shops WHERE id = ?)`,
              [user.shop_id]
            );

            // 2. Get Plan Modules
            const [planModules] = await pool.execute(
              `SELECT m.slug FROM subscriptions sub
               JOIN plan_features pf ON sub.plan_id = pf.plan_id
               JOIN modules m ON pf.module_id = m.id
               WHERE sub.shop_id = ? AND pf.enabled = 1 
               AND sub.status IN ('active', 'trialing')
               AND (sub.ends_at IS NULL OR sub.ends_at > NOW())`,
              [user.shop_id]
            );

            // 3. Get Overrides
            const [overrideModules] = await pool.execute(
              `SELECT m.slug FROM tenant_feature_overrides tfo
               JOIN modules m ON tfo.module_id = m.id
               WHERE tfo.shop_id = ? AND tfo.enabled = 1 
               AND (tfo.expires_at IS NULL OR tfo.expires_at > NOW())`,
              [user.shop_id]
            );

            // 4. Combine: Intersection of Business Type and (Plan + Overrides)
            const btSlugs = new Set(btModules.map(r => r.slug));
            const planAndOverrideSlugs = new Set([
              ...planModules.map(r => r.slug),
              ...overrideModules.map(r => r.slug)
            ]);

            let finalAllowedModules = [];
            
            if (user.role_name === 'Super Admin') {
              finalAllowedModules = ['all'];
            } else {
              // Sirf wahi modules jo Business Type support karta hai AUR Plan mein included hain
              for (const slug of btSlugs) {
                if (planAndOverrideSlugs.has(slug)) {
                  finalAllowedModules.push(slug);
                }
              }
            }

            res.locals.allowedModules = finalAllowedModules;

          } catch (entErr) {
            console.error('Error fetching entitlements:', entErr);
            res.locals.allowedModules = [];
          }
        } else if (user.role_name === 'Super Admin') {
          res.locals.allowedModules = ['all'];
        }
      } else {
        res.locals.user = null;
      }
    } else {
      res.locals.user = null;
    }
    next();
  } catch (err) {
    console.error('Error loading user/shop:', err);
    res.locals.user = null;
    next();
  }
});

app.use(async (req, res, next) => {
  if (req.session?.userId) {
    try {
      const permissionData = await permissionHelper.getUserPermissions(req.session.userId);
      req.userPermissions = permissionData.list.map(perm => perm.slug);
      res.locals.userPermissions = permissionData;
      res.locals.userPermissionSlugs = req.userPermissions;
      res.locals.currentUser = res.locals.user;
    } catch (err) {
      console.error('Error loading user permissions:', err);
      req.userPermissions = [];
      res.locals.userPermissions = { list: [], byModule: {} };
      res.locals.userPermissionSlugs = [];
      res.locals.currentUser = res.locals.user || null;
    }
  } else {
    req.userPermissions = [];
    res.locals.userPermissions = { list: [], byModule: {} };
    res.locals.userPermissionSlugs = [];
    res.locals.currentUser = null;
  }
  next();
});


/* ------------------ HOME ROUTE ------------------ */
app.get('/', async (req, res) => {
  if (req.session.userId) {
    const roleName = String(req.session.roleName || '')
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (roleName === 'super admin') {
      return res.redirect('/admin/dashboard');
    }
    return res.redirect('/dashboard');
  }
  try {
    const [testimonials] = await pool.execute(
      `SELECT f.subject, f.message, f.rating, s.name AS shop_name
       FROM feedback f
       JOIN shops s ON f.shop_id = s.id
       WHERE f.show_on_website = 1 AND f.rating IS NOT NULL
       ORDER BY f.created_at DESC LIMIT 6`
    );
    const [pricingPlans] = await pool.execute(
      `SELECT id AS plan_id, name, price AS monthly_price, description
       FROM plans WHERE is_active = 1 ORDER BY price ASC`
    );
    res.render('index', { title: 'Home', testimonials, pricingPlans });
  } catch (err) {
    console.error('Home page data error:', err);
    res.render('index', { title: 'Home', testimonials: [], pricingPlans: [] });
  }
});

/* ------------------ STATIC PUBLIC PAGES ------------------ */
app.get('/about', (req, res) => res.render('about', { title: 'About Us' }));
app.get('/contact', (req, res) => res.render('contact', {
  title: 'Contact Us',
  success: req.query.success,
  error: req.query.error
}));
app.post('/contact', async (req, res) => {
  try {
    const { name, email, subject, message } = req.body;
    if (!name || !email || !subject || !message) {
      return res.redirect('/contact?error=Please complete all fields');
    }
    const emailResult = await sendEmail(
      process.env.CONTACT_EMAIL_TO || process.env.SMTP_USER,
      `New Contact Message: ${subject}`,
      getContactNotificationEmail({ name, email, subject, message })
    );
    let savedToDb = false;
    try {
      const publicShopId = process.env.CONTACT_SHOP_ID || null;
      const [shops] = publicShopId
        ? await pool.execute('SELECT id FROM shops WHERE id = ? LIMIT 1', [publicShopId])
        : await pool.execute('SELECT id FROM shops ORDER BY created_at ASC LIMIT 1');
      if (shops.length) {
        await pool.execute(
          `INSERT INTO feedback (id, shop_id, subject, message, rating, status)
           VALUES (UUID(), ?, ?, ?, NULL, 'new')`,
          [shops[0].id, `[Contact] ${subject}`, `From: ${name} <${email}>\n\n${message}`]
        );
        savedToDb = true;
      }
    } catch (dbErr) { console.error('Contact form DB save error:', dbErr); }
    if (emailResult.success || savedToDb) {
      return res.redirect('/contact?success=Message sent successfully');
    }
    res.redirect('/contact?error=Unable to send message right now.');
  } catch (err) {
    console.error('Contact form error:', err);
    res.redirect('/contact?error=Unable to send message right now');
  }
});
app.get('/privacy', (req, res) => res.render('privacy', { title: 'Privacy Policy' }));
app.get('/pricing', async (req, res) => {
  try {
    const [pricingPlans] = await pool.execute(
      `SELECT id AS plan_id, name, price AS monthly_price, description
       FROM plans WHERE is_active = 1 ORDER BY price ASC`
    );
    res.render('pricing', { title: 'Subscription Plans', pricingPlans });
  } catch (err) {
    console.error('Pricing page error:', err);
    res.render('pricing', { title: 'Subscription Plans', pricingPlans: [] });
  }
});

/* ------------------ ROUTES ------------------ */

const subscriptionRoutes = require('./routes/subscription');
const { requireSubscription, attachSubscription } = require('./middleware/subscription');

// Subscription routes — must come BEFORE the subscription gate
app.use('/subscription', subscriptionRoutes);

// Attach subscription info to every request (soft check)
app.use(attachSubscription);

// Apply subscription gate to all other routes
// (or apply it selectively to routes that should be gated)
app.use(requireSubscription);

// Auth routes
app.use('/', require('./routes/auth'));
app.use('/', require('./routes/register'));

// Admin routes
app.use('/admin', require('./routes/admin'));

// AI Routes
app.use('/api/ai', require('./routes/ai'));            
app.use('/api/ai-data', require('./routes/aiDataApi')); 

// Dashboard
app.use('/', isAuthenticated, require('./routes/dashboard'));

// ======================================================
// ENTITLEMENT MIDDLEWARE ON PROTECTED ROUTES
// ======================================================
app.use('/products', isAuthenticated, mobileReadOnly, checkModuleAccess(['inventory', 'restaurant_operations']), require('./routes/products'));
app.use('/inventory/transfers', isAuthenticated, mobileReadOnly, checkModuleAccess(['inventory', 'restaurant_operations']), require('./routes/inventoryTransfers'));
app.use('/bills', isAuthenticated, mobileReadOnly, checkModuleAccess(['pos', 'restaurant_operations']), require('./routes/bills'));
app.use('/Allbills', isAuthenticated, mobileReadOnly, checkModuleAccess('pos'), require('./routes/Allbills'));
app.use('/customer', isAuthenticated, mobileReadOnly, require('./routes/customer'));
app.use('/customers', isAuthenticated, mobileReadOnly, require('./routes/customer'));
app.use('/EmpMgmt', isAuthenticated, mobileReadOnly, require('./routes/EmpMgmt'));
app.use('/branches', isAuthenticated, mobileReadOnly, require('./routes/branches'));

app.use('/alerts', isAuthenticated, checkModuleAccess('inventory'), roleAuth.requirePermissionOrAdmin('inventory.alerts', 'You need inventory access to view stock alerts.'), require('./routes/alerts'));
app.use('/activity', isAuthenticated, require('./routes/activity'));
app.use('/raw', isAuthenticated, checkModuleAccess(['inventory', 'restaurant_operations']), require('./routes/raw'));

app.use('/expenses', isAuthenticated, require('./routes/expenses'));
app.use('/cash-deposits', isAuthenticated, roleAuth.requirePermissionOrAdmin('cash.view', 'You need cash access to view this page.'), require('./routes/cashDeposits'));

app.use('/reports', isAuthenticated, mobileReadOnly, checkModuleAccess('reports'), require('./routes/reports'));
app.use('/shop_setting', isAuthenticated, require('./routes/shop'));
app.use('/user_profile', isAuthenticated, require('./routes/user'));
app.use('/suppliers', isAuthenticated, mobileReadOnly, checkModuleAccess(['suppliers', 'restaurant_operations']), require('./routes/suppliers'));
app.use('/feedback', isAuthenticated, mobileReadOnly, require('./routes/feedback'));
app.use('/restaurant', isAuthenticated, checkModuleAccess('restaurant_operations'), require('./routes/restaurant'));

/* ------------------ 404 ------------------ */
app.use((req, res) => {
  res.status(404).render('404', { title: 'Page Not Found' });
});

/* ------------------ ERROR HANDLER ------------------ */
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).render('error', {
    title: 'Error',
    message: err.message || 'Something went wrong',
    error: process.env.NODE_ENV === 'development' ? err : null
  });
});

module.exports = app;