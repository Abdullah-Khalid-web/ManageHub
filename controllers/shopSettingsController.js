const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const multer = require('multer');
const { pool } = require('../db');
const { requireSettingsView, requireSettingsEdit } = require('../middleware/roleAuth');
const RoleHelper = require('../helpers/roleHelper');

// ---------- Multer Setup ----------
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = path.join(__dirname, '../public/uploads/shop_logos');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        cb(null, `logo-${req.session.shopId}-${Date.now()}${path.extname(file.originalname)}`);
    }
});
const upload = multer({
    storage,
    limits: { fileSize: 2 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        file.mimetype.startsWith('image/') ? cb(null, true) : cb(new Error('Only images allowed'));
    }
});

// ---------- Helpers ----------
function requireOwnerOnly(req, res, next) {
    if (!req.session?.userId) return res.status(401).json({ success: false, message: 'Please login first' });
    if (new RoleHelper(req.session).isAdmin()) return next();
    return res.status(403).json({ success: false, message: 'Only owner/admin can do this' });
}

// **LOGO PATH FIX**
function getLogoPath(logo) {
    if (!logo) return null;
    if (logo.startsWith('http')) return logo;
    if (logo.startsWith('/')) return logo;
    if (logo.startsWith('uploads/')) return `/${logo}`;
    return `/uploads/shop_logos/${logo}`;
}

const getShopData = async (req, res, next) => {
    if (!req.session.shopId) {
        return res.status(403).json({ success: false, message: 'Shop not identified' });
    }
    try {
        const [shops] = await pool.execute('SELECT * FROM shops WHERE id = ?', [req.session.shopId]);
        req.shop = {
            id: req.session.shopId,
            name: shops[0]?.name || 'My Shop',
            email: shops[0]?.email || '',
            phone: shops[0]?.phone || '',
            address: shops[0]?.address || '',
            logo: getLogoPath(shops[0]?.logo),
            plan: shops[0]?.plan || 'Free',
            currency: shops[0]?.currency || 'PKR',
            primary_color: shops[0]?.primary_color || '#4e73df',
            secondary_color: shops[0]?.secondary_color || '#858796',
            status: shops[0]?.status || 'active'
        };
        next();
    } catch (err) {
        console.error('getShopData error:', err);
        req.shop = { id: req.session.shopId, name: 'My Shop', logo: null, currency: 'PKR', primary_color: '#4e73df', secondary_color: '#858796', status: 'active' };
        next();
    }
};

// ---------- GET: Shop Settings Page ----------
router.get('/', requireSettingsView, getShopData, async (req, res) => {
    try {
        const shopId = req.session.shopId;

        const [shops] = await pool.execute('SELECT * FROM shops WHERE id = ?', [shopId]);
        if (!shops.length) {
            return res.status(404).render('error', { title: 'Not Found', message: 'Shop not found', error: null });
        }

        const shop = shops[0];

        // Active Subscription
        const [activeSubs] = await pool.execute(`
            SELECT id, plan_name_snapshot AS plan_name, price_snapshot AS price, 
                   billing_cycle AS duration, starts_at, ends_at AS expires_at, status
            FROM subscriptions WHERE shop_id = ? AND status = 'active'
            ORDER BY ends_at DESC LIMIT 1
        `, [shopId]);

        // Pending Subscription
        const [pendingSubs] = await pool.execute(`
            SELECT s.id, s.plan_name_snapshot AS plan_name, s.price_snapshot AS price,
                   s.billing_cycle, s.created_at,
                   inv.id AS invoice_id, inv.invoice_number, inv.provider_reference, inv.status AS invoice_status
            FROM subscriptions s
            LEFT JOIN subscription_invoices inv ON inv.subscription_id = s.id
            WHERE s.shop_id = ? AND s.status = 'pending'
            ORDER BY s.created_at DESC LIMIT 1
        `, [shopId]);

        // History
        const [subscriptionHistory] = await pool.execute(`
            SELECT id, plan_name_snapshot AS plan_name, price_snapshot AS price,
                   billing_cycle AS duration, starts_at, ends_at AS expires_at, status
            FROM subscriptions WHERE shop_id = ?
            ORDER BY created_at DESC LIMIT 10
        `, [shopId]);

        // Plans
        const [pricingPlans] = await pool.execute(`
            SELECT id AS plan_id, name, price AS monthly_price, description, trial_days
            FROM plans WHERE is_active = 1 ORDER BY price
        `);

        // Stats
        const [stats] = await pool.execute(`
            SELECT 
                (SELECT COUNT(*) FROM users WHERE shop_id = ? AND status = 'active') AS total_users,
                (SELECT COUNT(*) FROM products WHERE shop_id = ?) AS total_products,
                (SELECT COUNT(*) FROM customers WHERE shop_id = ?) AS total_customers,
                (SELECT COUNT(*) FROM bills WHERE shop_id = ? AND DATE(created_at) = CURDATE()) AS today_sales
        `, [shopId, shopId, shopId, shopId]);

        // **SAFE RENDER**
        res.render('shop_settings/index', {
            title: 'Shop Settings',
            shop: {
                id: req.session.shopId,
                name: shop.name,
                email: shop.email,
                phone: shop.phone,
                address: shop.address,
                logo: getLogoPath(shop.logo),
                plan: shop.plan,
                currency: shop.currency,
                primary_color: shop.primary_color,
                secondary_color: shop.secondary_color,
                status: shop.status,
                created_at: shop.created_at
            },
            activeSubscription: activeSubs.length ? activeSubs[0] : null,
            pendingSubscription: pendingSubs.length ? pendingSubs[0] : null,
            subscriptionHistory: subscriptionHistory || [],
            pricingPlans: pricingPlans || [],
            stats: stats[0] || { total_users: 0, total_products: 0, total_customers: 0, today_sales: 0 },
            success: req.query.success,
            error: req.query.error
        });
    } catch (err) {
        console.error('❌ Error loading settings:', err);
        // Fallback render taake blank page na aaye
        res.status(500).render('shop_settings/index', {
            title: 'Shop Settings',
            shop: req.shop || { name: 'Shop', logo: null, currency: 'PKR' },
            activeSubscription: null,
            pendingSubscription: null,
            subscriptionHistory: [],
            pricingPlans: [],
            stats: { total_users: 0, total_products: 0, total_customers: 0, today_sales: 0 },
            success: null,
            error: 'Unable to load settings: ' + err.message
        });
    }
});

// ---------- POST: Update Shop Info ----------
router.post('/update', requireSettingsEdit, getShopData, upload.single('logo'), async (req, res) => {
    let conn;
    try {
        const { name, email, phone, address, currency, primary_color, secondary_color } = req.body;
        const shopId = req.session.shopId;

        conn = await pool.getConnection();
        await conn.beginTransaction();

        if (email) {
            const [dup] = await conn.execute('SELECT id FROM shops WHERE email = ? AND id != ?', [email, shopId]);
            if (dup.length) {
                conn.release();
                return res.redirect('/shop_setting?error=Email already registered with another shop');
            }
        }

        const fields = ['name = ?', 'email = ?', 'phone = ?', 'address = ?', 'currency = ?', 'primary_color = ?', 'secondary_color = ?', 'updated_at = NOW()'];
        const values = [name, email || null, phone || null, address || null, currency || 'PKR', primary_color || '#4e73df', secondary_color || '#858796'];

        if (req.file) {
            fields.push('logo = ?');
            values.push(req.file.filename);

            const [oldShop] = await conn.execute('SELECT logo FROM shops WHERE id = ?', [shopId]);
            if (oldShop[0]?.logo) {
                const oldPath = path.join(__dirname, '../public/uploads/shop_logos', oldShop[0].logo);
                if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
            }
        }

        values.push(shopId);
        await conn.execute(`UPDATE shops SET ${fields.join(', ')} WHERE id = ?`, values);
        await conn.commit();
        conn.release();

        req.session.shopName = name;
        res.redirect('/shop_setting?success=Shop information updated');
    } catch (err) {
        if (conn) { await conn.rollback(); conn.release(); }
        if (req.file) fs.unlink(req.file.path, () => {});
        console.error('Update shop error:', err);
        res.redirect('/shop_setting?error=' + encodeURIComponent(err.message));
    }
});

// ---------- POST: Subscribe (Easypaisa) ----------
router.post('/subscribe', requireSettingsEdit, getShopData, async (req, res) => {
    const { plan_id, duration, easypaisa_mobile, easypaisa_tid } = req.body;
    let conn;

    try {
        if (!plan_id || !duration || !easypaisa_mobile || !easypaisa_tid) {
            return res.redirect('/shop_setting?error=All fields are required');
        }

        const mobileClean = String(easypaisa_mobile).replace(/\D/g, '');
        if (!/^0?3\d{9}$/.test(mobileClean)) {
            return res.redirect('/shop_setting?error=Invalid Easypaisa mobile number');
        }

        const tid = String(easypaisa_tid).trim();
        if (tid.length < 4) {
            return res.redirect('/shop_setting?error=Invalid Transaction ID');
        }

        const [dupTid] = await pool.execute(
            `SELECT id FROM subscription_invoices WHERE provider = 'easypaisa' AND provider_reference = ? LIMIT 1`,
            [tid]
        );
        if (dupTid.length) {
            return res.redirect('/shop_setting?error=This transaction ID has already been used');
        }

        const [plans] = await pool.execute(`SELECT * FROM plans WHERE id = ?`, [plan_id]);
        if (!plans.length) return res.redirect('/shop_setting?error=Invalid plan selected');

        const plan = plans[0];
        let price = Number(plan.price) || 0;
        if (duration === 'quarterly') price = price * 3;
        if (duration === 'yearly') price = Math.round(price * 12 * 0.8);

        const shopId = req.session.shopId;
        conn = await pool.getConnection();
        await conn.beginTransaction();

        const subId = crypto.randomUUID();
        await conn.execute(`
            INSERT INTO subscriptions 
                (id, shop_id, plan_id, billing_cycle, plan_name_snapshot, price_snapshot, currency_snapshot, status, starts_at, ends_at)
            VALUES (?, ?, ?, ?, ?, ?, 'PKR', 'pending', NULL, NULL)
        `, [subId, shopId, plan.id, duration, plan.name, price]);

        const invId = crypto.randomUUID();
        const invNumber = `MH-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
        const dueAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

        await conn.execute(`
            INSERT INTO subscription_invoices
                (id, shop_id, subscription_id, invoice_number, subtotal, discount, tax, total, currency, status, due_at, provider, provider_reference, payment_method)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?, 'PKR', 'pending', ?, 'easypaisa', ?, 'easypaisa')
        `, [invId, shopId, subId, invNumber, price, price, dueAt, tid]);

        await conn.execute(`
            INSERT INTO subscription_events (id, subscription_id, shop_id, event_type, metadata)
            VALUES (?, ?, ?, 'created',
                JSON_OBJECT('plan_id', ?, 'billing_cycle', ?, 'price', ?, 'payment_method', 'easypaisa', 'pending_verification', true))
        `, [crypto.randomUUID(), subId, shopId, plan.id, duration, price]);

        await conn.commit();
        conn.release();

        res.redirect('/shop_setting?success=Payment submitted! Admin will verify your transaction shortly.');
    } catch (err) {
        if (conn) { await conn.rollback(); conn.release(); }
        console.error('Subscribe error:', err);
        res.redirect('/shop_setting?error=' + encodeURIComponent(err.message));
    }
});

// ---------- POST: Cancel Subscription ----------
router.post('/cancel-subscription', requireSettingsEdit, getShopData, async (req, res) => {
    let conn;
    try {
        const shopId = req.session.shopId;
        conn = await pool.getConnection();
        await conn.beginTransaction();

        await conn.execute(`UPDATE subscriptions SET status = 'cancelled', updated_at = NOW() WHERE shop_id = ? AND status = 'active'`, [shopId]);
        await conn.execute(`UPDATE shops SET status = 'inactive', updated_at = NOW() WHERE id = ?`, [shopId]);

        await conn.commit();
        conn.release();
        res.redirect('/shop_setting?success=Subscription cancelled');
    } catch (err) {
        if (conn) { await conn.rollback(); conn.release(); }
        res.redirect('/shop_setting?error=' + encodeURIComponent(err.message));
    }
});

// ---------- POST: Update Shop Status ----------
router.post('/update-status', requireSettingsEdit, getShopData, async (req, res) => {
    const { status } = req.body;
    if (!['active', 'inactive', 'suspended'].includes(status)) {
        return res.redirect('/shop_setting?error=Invalid status');
    }
    let conn;
    try {
        conn = await pool.getConnection();
        await conn.beginTransaction();
        const shopId = req.session.shopId;
        await conn.execute(`UPDATE shops SET status = ?, updated_at = NOW() WHERE id = ?`, [status, shopId]);
        if (status !== 'active') {
            await conn.execute(`UPDATE users SET status = 'inactive', updated_at = NOW() WHERE shop_id = ? AND id != ?`, [shopId, req.session.userId]);
        }
        await conn.commit();
        conn.release();
        res.redirect('/shop_setting?success=Shop status updated');
    } catch (err) {
        if (conn) { await conn.rollback(); conn.release(); }
        res.redirect('/shop_setting?error=' + encodeURIComponent(err.message));
    }
});

// ---------- POST: Reset Data ----------
router.post('/reset-data', requireOwnerOnly, getShopData, async (req, res) => {
    if (req.body.confirmText !== 'RESET') return res.status(400).json({ success: false, message: 'Type RESET to confirm' });

    let conn;
    try {
        const shopId = req.session.shopId;
        const tempPass = await bcrypt.hash('Reset@123', 10);

        conn = await pool.getConnection();
        await conn.beginTransaction();

        const tables = ['bill_items', 'bills', 'stock_in', 'inventory', 'ingredients', 'raw_material_stock_movements', 'supplier_transactions', 'supplier_balance', 'user_loan_ledger', 'user_loan', 'user_salary', 'user_cash_submission', 'cash_register', 'products', 'raw_materials', 'suppliers', 'customers', 'expenses'];
        for (const t of tables) {
            await conn.execute(`DELETE FROM ${t} WHERE shop_id = ?`, [shopId]);
        }
        await conn.execute(`UPDATE users SET password = ?, updated_at = NOW() WHERE shop_id = ?`, [tempPass, shopId]);
        await conn.commit();
        conn.release();

        res.json({ success: true, message: `Data reset. All users password set to Reset@123` });
    } catch (err) {
        if (conn) { await conn.rollback(); conn.release(); }
        res.status(500).json({ success: false, message: err.message });
    }
});

// ---------- POST: Delete Shop ----------
router.post('/delete', requireOwnerOnly, getShopData, async (req, res) => {
    if (req.body.confirmText !== 'DELETE') return res.status(400).json({ success: false, message: 'Type DELETE to confirm' });

    let conn;
    try {
        const shopId = req.session.shopId;
        conn = await pool.getConnection();
        await conn.beginTransaction();

        const tables = ['bill_items', 'bills', 'stock_in', 'inventory', 'ingredients', 'raw_material_stock_movements', 'supplier_transactions', 'supplier_balance', 'user_loan_ledger', 'user_loan', 'user_salary', 'user_cash_submission', 'cash_register', 'products', 'raw_materials', 'suppliers', 'customers', 'expenses', 'subscriptions', 'feedback', 'users'];
        for (const t of tables) {
            await conn.execute(`DELETE FROM ${t} WHERE shop_id = ?`, [shopId]);
        }
        await conn.execute(`DELETE FROM shops WHERE id = ?`, [shopId]);
        await conn.commit();
        conn.release();

        req.session.destroy(() => res.json({ success: true, message: 'Shop deleted' }));
    } catch (err) {
        if (conn) { await conn.rollback(); conn.release(); }
        res.status(500).json({ success: false, message: err.message });
    }
});

module.exports = router;