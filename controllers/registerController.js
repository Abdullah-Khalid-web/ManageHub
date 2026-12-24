const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { pool } = require('../db'); // Apne db connection ke hisaab se path verify kar lena

/* ============================================================
   1. SHOW WIZARD (Registration Page Render)
   ============================================================ */
exports.showWizard = async (req, res) => {
  try {
    const [businessTypes] = await pool.execute(
      `SELECT id, name, slug FROM business_types WHERE is_active = 1 ORDER BY name ASC`
    );

    const [currencies] = await pool.execute(
      `SELECT code, name, symbol FROM currencies WHERE is_active = 1 ORDER BY id ASC`
    );

    return res.render('auth/register-wizard', {
      title: 'Register Your Business | ManageHub',
      businessTypes,
      currencies,
      error: null,
      success: null
    });
  } catch (err) {
    console.error('❌ showWizard DB Error:', err);
    return res.render('auth/register-wizard', {
      title: 'Register Your Business | ManageHub',
      businessTypes: [],
      currencies: [],
      error: 'Unable to load registration form. Database connection failed.',
      success: null
    });
  }
};

/* ============================================================
   2. FETCH PLANS (Step 3 ke liye API)
   ============================================================ */
exports.fetchPlansByBusinessType = async (req, res) => {
  try {
    const { businessTypeId } = req.query;
    if (!businessTypeId) {
      return res.status(400).json({ success: false, message: 'Business Type ID is required' });
    }

    const [plans] = await pool.execute(
      `SELECT p.id, p.name, p.slug, p.description, p.billing_cycle,
              p.price, p.trial_days, p.sort_order
         FROM plans p
         JOIN plan_business_types pbt ON pbt.plan_id = p.id
        WHERE pbt.business_type_id = ? AND p.is_active = 1
        ORDER BY p.sort_order ASC, p.price ASC`,
      [businessTypeId]
    );

    if (plans.length > 0) {
      const planIds = plans.map((p) => p.id);
      const placeholders = planIds.map(() => '?').join(',');

      const [features] = await pool.execute(
        `SELECT pf.plan_id, m.id AS module_id, m.name AS module_name, m.slug AS module_slug, pf.enabled
           FROM plan_features pf
           JOIN modules m ON m.id = pf.module_id
          WHERE pf.plan_id IN (${placeholders})`,
        planIds
      );

      const [limits] = await pool.execute(
        `SELECT plan_id, limit_key, limit_value FROM plan_limits WHERE plan_id IN (${placeholders})`,
        planIds
      );

      const groupByPlan = (arr) => arr.reduce((acc, row) => {
        (acc[row.plan_id] ||= []).push(row);
        return acc;
      }, {});

      const featByPlan = groupByPlan(features);
      const limitByPlan = groupByPlan(limits);

      plans.forEach((p) => {
        p.features = (featByPlan[p.id] || []).filter((f) => f.enabled);
        p.limits = limitByPlan[p.id] || [];
      });
    }

    return res.json({ success: true, plans });
  } catch (err) {
    console.error('❌ fetchPlansByBusinessType Error:', err);
    return res.status(500).json({ success: false, message: 'Unable to load plans from database' });
  }
};

/* ============================================================
   3. FINAL REGISTER (Step 5 - Form Submit)
   ============================================================ */
exports.register = async (req, res) => {
  const {
    businessTypeId, shopName, shopEmail, shopPhone, shopAddress,
    shopCity, shopCountry, currency,
    planId, billingCycle,
    ownerName, ownerEmail, ownerPhone, cnic,
    ownerPassword, confirmPassword,
    easypaisaMobile, easypaisaTxnRef,
    draftToken,
  } = req.body;

  const renderError = async (message, code = 400) => {
    try {
      const [businessTypes] = await pool.execute(
        `SELECT id, name, slug FROM business_types WHERE is_active = 1 ORDER BY name ASC`
      );
      const [currencies] = await pool.execute(
        `SELECT code, name, symbol FROM currencies WHERE is_active = 1 ORDER BY id ASC`
      );

      return res.status(code).render('auth/register-wizard', {
        title: 'Register Your Business | ManageHub',
        businessTypes,
        currencies,
        error: message,
        success: null
      });
    } catch (e) {
      return res.status(500).send(message);
    }
  };

  if (!businessTypeId || !shopName || !shopEmail || !planId || !billingCycle) {
    return renderError('Please complete all business information and select a plan.');
  }
  if (!ownerName || !ownerEmail || !ownerPassword) {
    return renderError('Owner name, email and password are required.');
  }
  if (ownerPassword !== confirmPassword) {
    return renderError('Passwords do not match.');
  }
  if (!easypaisaMobile || !easypaisaTxnRef) {
    return renderError('Easypaisa mobile number and transaction ID are required.');
  }

  const mobileClean = String(easypaisaMobile).replace(/\D/g, '');
  if (!/^0?3\d{9}$/.test(mobileClean)) {
    return renderError('Invalid Easypaisa mobile number. Format: 03XXXXXXXXX');
  }

  const txnRef = String(easypaisaTxnRef).trim();
  if (txnRef.length < 4) {
    return renderError('Invalid Easypaisa Transaction ID (TID).');
  }

  let conn;
  try {
    const [btRows] = await pool.execute(
      `SELECT id, name FROM business_types WHERE id = ? AND is_active = 1 LIMIT 1`,
      [businessTypeId]
    );
    if (!btRows.length) return renderError('Invalid Business Type selected.');

    const [planRows] = await pool.execute(
      `SELECT p.id, p.name, p.billing_cycle, p.price, p.trial_days
         FROM plans p
         JOIN plan_business_types pbt ON pbt.plan_id = p.id
        WHERE p.id = ? AND pbt.business_type_id = ? AND p.is_active = 1
        LIMIT 1`,
      [planId, businessTypeId]
    );
    if (!planRows.length) return renderError('Selected plan is not available for this business type.');
    const plan = planRows[0];

    let price = Number(plan.price) || 0;
    if (billingCycle === 'quarterly') price = price * 3;
    if (billingCycle === 'yearly')    price = Math.round(price * 12 * 0.8);

    const [dupTid] = await pool.execute(
      `SELECT id FROM subscription_invoices WHERE provider = 'easypaisa' AND provider_reference = ? LIMIT 1`,
      [txnRef]
    );
    if (dupTid.length) {
      return renderError('This Easypaisa transaction reference has already been used.');
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();

    /* ---------- 1) SHOP ---------- */
    const shopId = crypto.randomUUID();

    await conn.execute(
      `INSERT INTO shops
         (id, name, business_type_id, email, phone, address, city, country, currency,
          logo, primary_color, secondary_color, status, trial_used, setup_step, setup_completed_at)
       VALUES
         (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_setup', 0, 5, NULL)`,
      [
        shopId, shopName.trim(), businessTypeId, shopEmail.trim(), shopPhone || null,
        shopAddress || null, shopCity || null, shopCountry || 'Pakistan', currency || 'PKR',
        req.file ? `${req.file.filename}` : null, '#0ea5e9', '#0f172a'
      ]
    );

    /* ---------- 2) MAIN BRANCH (now with email) ---------- */
    const mainBranchId = crypto.randomUUID();

    await conn.execute(
      `INSERT INTO branches
         (id, shop_id, name, address, phone, email, is_main, status)
       VALUES
         (?, ?, ?, ?, ?, ?, 1, 'active')`,
      [
        mainBranchId,
        shopId,
        `${shopName.trim()} - Main`,
        shopAddress || null,
        shopPhone || null,
        shopEmail.trim(),       // ⭐ main branch email = shop email
      ]
    );

    /* ---------- 3) OWNER USER (with home_branch_id) ---------- */
    const [[ownerRole]] = await conn.execute(
      `SELECT id FROM roles WHERE role_name = 'Admin' LIMIT 1`
    );
    if (!ownerRole) throw new Error('Admin role not found in database. Please insert it first.');

    const hashedPassword = await bcrypt.hash(ownerPassword, 10);
    const ownerId = crypto.randomUUID();

    await conn.execute(
      `INSERT INTO users
         (id, shop_id, home_branch_id, role_id, name, email, password, phone, cnic, status)
       VALUES
         (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
      [
        ownerId,
        shopId,
        mainBranchId,           // ⭐ home branch
        ownerRole.id,
        ownerName.trim(),
        ownerEmail.trim(),
        hashedPassword,
        ownerPhone || null,
        cnic || null,
      ]
    );

    /* ---------- 4) PIVOT: owner ⇄ main branch ---------- */
    const pivotId = crypto.randomUUID();
    await conn.execute(
      `INSERT INTO branch_has_users (id, branch_id, user_id, is_primary)
       VALUES (?, ?, ?, 1)`,
      [pivotId, mainBranchId, ownerId]
    );

    /* ---------- 5) Link owner to shop ---------- */
    await conn.execute(
      `UPDATE shops SET owner_id = ? WHERE id = ?`,
      [ownerId, shopId]
    );

    /* ---------- 6) SUBSCRIPTION ---------- */
    const subscriptionId = crypto.randomUUID();

    await conn.execute(
      `INSERT INTO subscriptions
         (id, shop_id, plan_id, billing_cycle, plan_name_snapshot, price_snapshot, currency_snapshot, status, starts_at, ends_at)
       VALUES
         (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL)`,
      [subscriptionId, shopId, plan.id, billingCycle, plan.name, price, currency || 'PKR']
    );

    /* ---------- 7) INVOICE ---------- */
    const invoiceId = crypto.randomUUID();
    const invoiceNumber = `MH-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
    const dueAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    await conn.execute(
      `INSERT INTO subscription_invoices
         (id, shop_id, subscription_id, invoice_number, subtotal, discount, tax, total, currency, status, due_at, provider, provider_reference, payment_method)
       VALUES
         (?, ?, ?, ?, ?, 0, 0, ?, ?, 'pending', ?, 'easypaisa', ?, 'easypaisa')`,
      [invoiceId, shopId, subscriptionId, invoiceNumber, price, price, currency || 'PKR', dueAt, txnRef]
    );

    /* ---------- 8) EVENT LOG ---------- */
    const eventId = crypto.randomUUID();
    await conn.execute(
      `INSERT INTO subscription_events (id, subscription_id, shop_id, event_type, metadata)
       VALUES (?, ?, ?, 'created',
          JSON_OBJECT('plan_id', ?, 'billing_cycle', ?, 'price', ?, 'payment_method', 'easypaisa', 'pending_verification', true))`,
      [eventId, subscriptionId, shopId, plan.id, billingCycle, price]
    );

    /* ---------- 9) USAGE COUNTERS (branches = 1) ---------- */
    const counterValues = {
      users: 1,        // owner counts as 1 user
      branches: 1,     // ⭐ main branch already created
      products: 0,
      storage_mb: 0,
    };

    for (const [key, val] of Object.entries(counterValues)) {
      await conn.execute(
        `INSERT INTO usage_counters (id, shop_id, counter_key, used_value)
         VALUES (?, ?, ?, ?)`,
        [crypto.randomUUID(), shopId, key, val]
      );
    }

    await conn.commit();

    if (draftToken) {
      await pool.execute(`DELETE FROM registration_drafts WHERE draft_token = ?`, [draftToken]).catch(() => {});
    }

    const message = 'Registration submitted successfully. Please log in; your account will be activated after payment verification.';
    return res.redirect(`/login?success=${encodeURIComponent(message)}`);

  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    console.error('❌ Registration Error:', err);
    return renderError('Registration failed due to a server error. Please try again.', 500);
  } finally {
    if (conn) conn.release();
  }
};

/* ============================================================
   4. PAYMENT SUCCESS PAGE (Fetch Status from DB)
   ============================================================ */
exports.paymentSuccess = async (req, res) => {
  try {
    const { shop: shopId } = req.query;

    if (!shopId) {
      return res.render('auth/payment-success', { shop: null, invoiceStatus: 'pending' });
    }

    const [rows] = await pool.execute(
      `SELECT
         s.name AS shop_name,
         s.email AS shop_email,
         sub.plan_name_snapshot AS plan_name,
         sub.price_snapshot,
         sub.currency_snapshot,
         sub.billing_cycle,
         inv.status AS invoice_status
       FROM shops s
       LEFT JOIN subscriptions sub ON sub.shop_id = s.id
       LEFT JOIN subscription_invoices inv ON inv.subscription_id = sub.id
       WHERE s.id = ?
       ORDER BY inv.created_at DESC LIMIT 1`,
      [shopId]
    );

    if (rows.length === 0) {
       return res.render('auth/payment-success', { shop: null, invoiceStatus: 'pending' });
    }

    const shopData = rows[0];
    const invStatus = shopData.invoice_status || 'pending';
    const formattedPrice = shopData.price_snapshot ? Number(shopData.price_snapshot).toLocaleString() : '0';

    return res.render('auth/payment-success', {
      shop: { ...shopData, formattedPrice },
      invoiceStatus: invStatus
    });

  } catch (err) {
    console.error('❌ Payment Success Error:', err);
    return res.render('auth/payment-success', {
      shop: null,
      invoiceStatus: 'pending'
    });
  }
};