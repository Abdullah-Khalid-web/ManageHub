const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const crypto = require('crypto');

// ============================================================
// MIDDLEWARE — shop context
// ============================================================
const getShopContext = async (req, res, next) => {
    if (!req.session.userId) {
        return res.redirect('/login');
    }

    try {
        const [users] = await pool.execute(
            `SELECT u.shop_id FROM users u WHERE u.id = ?`,
            [req.session.userId]
        );

        if (users.length === 0 || !users[0].shop_id) {
            return res.redirect('/login');
        }

        req.shopId = users[0].shop_id;
        req.session.shopId = req.shopId;

        const [shops] = await pool.execute('SELECT * FROM shops WHERE id = ?', [req.shopId]);
        req.shop = shops[0] ? {
            id: req.shopId,
            name: shops[0].name || 'My Shop',
            currency: shops[0].currency || 'PKR',
            primary_color: shops[0].primary_color || '#e70d8d',
            secondary_color: shops[0].secondary_color || '#592d86'
        } : {
            id: req.shopId, name: 'My Shop', currency: 'PKR',
            primary_color: '#e70d8d', secondary_color: '#592d86'
        };

        next();
    } catch (err) {
        console.error('getShopContext error:', err);
        res.redirect('/login');
    }
};

// ============================================================
// GET /subscription — current subscription status
// ============================================================
router.get('/', (req, res) => {
    const required = req.query.required === '1' ? '?required=1' : '';
    res.redirect(`/subscription/plans${required}`);
});

// GET /subscription/plans
router.get('/plans', getShopContext, async (req, res) => {
    try {
        // Plans — no "features" column in schema
        const [plans] = await pool.execute(`
            SELECT id, name, slug, description, billing_cycle, price, is_active, sort_order
            FROM plans
            WHERE is_active = 1
            ORDER BY sort_order ASC, price ASC
        `);

        // Attach features via plan_features + modules join
        for (const plan of plans) {
            const [feats] = await pool.execute(`
                SELECT m.name
                FROM plan_features pf
                JOIN modules m ON pf.module_id = m.id
                WHERE pf.plan_id = ? AND pf.enabled = 1
                ORDER BY m.id ASC
            `, [plan.id]);
            plan.features = feats.map(f => f.name);
        }

        // Current subscription
        const [subs] = await pool.execute(`
            SELECT s.*, p.name AS plan_name, p.price, p.billing_cycle
            FROM subscriptions s
            JOIN plans p ON s.plan_id = p.id
            WHERE s.shop_id = ?
            ORDER BY s.created_at DESC
            LIMIT 1
        `, [req.shopId]);

        res.render('subscription/plans', {
            title: 'Choose a Plan',
            plans,
            currentSubscription: subs[0] || null,
            shop: req.shop,
            required: req.query.required === '1'
        });
    } catch (err) {
        console.error('Error loading plans:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'Failed to load plans',
            shop: req.shop
        });
    }
});

router.post('/subscribe', getShopContext, async (req, res) => {
    let connection;
    let transactionStarted = false;
    try {
        const { plan_id, billing_cycle, easypaisa_mobile, easypaisa_tid } = req.body;
        if (!plan_id || !billing_cycle || !easypaisa_mobile || !easypaisa_tid) {
            return res.status(400).json({ success: false, message: 'All payment details are required' });
        }

        if (!['monthly', 'quarterly', 'yearly'].includes(billing_cycle)) {
            return res.status(400).json({ success: false, message: 'Invalid billing cycle' });
        }

        const mobile = String(easypaisa_mobile).replace(/\D/g, '');
        if (!/^0?3\d{9}$/.test(mobile)) {
            return res.status(400).json({ success: false, message: 'Invalid Easypaisa mobile number' });
        }

        const transactionId = String(easypaisa_tid).trim();
        if (transactionId.length < 4) {
            return res.status(400).json({ success: false, message: 'Invalid transaction ID' });
        }

        connection = await pool.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        await connection.execute('SELECT id FROM shops WHERE id = ? FOR UPDATE', [req.shopId]);

        const [duplicateTransactions] = await connection.execute(
            `SELECT id FROM subscription_invoices
             WHERE provider = 'easypaisa' AND provider_reference = ? LIMIT 1`,
            [transactionId]
        );
        if (duplicateTransactions.length) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(409).json({ success: false, message: 'This transaction ID has already been used' });
        }

        const [pendingSubscriptions] = await connection.execute(
            `SELECT id FROM subscriptions
             WHERE shop_id = ? AND status = 'pending'
             ORDER BY created_at DESC LIMIT 1`,
            [req.shopId]
        );
        if (pendingSubscriptions.length) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(409).json({
                success: false,
                message: 'A subscription payment is already awaiting verification'
            });
        }

        const [plans] = await connection.execute(
            'SELECT * FROM plans WHERE id = ? AND is_active = 1',
            [plan_id]
        );
        if (plans.length === 0) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(404).json({ success: false, message: 'Plan not found' });
        }
        const plan = plans[0];

        const basePrice = Number(plan.price) || 0;
        const subtotal = billing_cycle === 'quarterly'
            ? basePrice * 3
            : billing_cycle === 'yearly' ? basePrice * 12 : basePrice;
        const total = billing_cycle === 'yearly' ? Math.round(subtotal * 0.8) : subtotal;
        const discount = subtotal - total;
        const subscriptionId = crypto.randomUUID();
        const invoiceId = crypto.randomUUID();
        const invoiceNumber = `MH-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
        const dueAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

        await connection.execute(`
            INSERT INTO subscriptions
            (id, shop_id, plan_id, billing_cycle, plan_name_snapshot, price_snapshot,
             currency_snapshot, status, starts_at, ends_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL)
        `, [
            subscriptionId,
            req.shopId,
            plan_id,
            billing_cycle,
            plan.name,
            total,
            req.shop.currency
        ]);

        await connection.execute(`
            INSERT INTO subscription_invoices
                (id, shop_id, subscription_id, invoice_number, subtotal, discount, tax,
                 total, currency, status, due_at, provider, provider_reference, payment_method)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'pending', ?, 'easypaisa', ?, 'easypaisa')
        `, [
            invoiceId,
            req.shopId,
            subscriptionId,
            invoiceNumber,
            subtotal,
            discount,
            total,
            req.shop.currency,
            dueAt,
            transactionId
        ]);

        await connection.execute(`
            INSERT INTO subscription_events (id, subscription_id, shop_id, event_type, metadata)
            VALUES (?, ?, ?, 'created',
                JSON_OBJECT('plan_id', ?, 'billing_cycle', ?, 'price', ?,
                            'payment_method', 'easypaisa', 'pending_verification', true))
        `, [crypto.randomUUID(), subscriptionId, req.shopId, plan.id, billing_cycle, total]);

        await connection.commit();
        transactionStarted = false;

        res.json({
            success: true,
            message: `Payment submitted for ${plan.name}. Admin will verify your transaction shortly.`,
            subscriptionId,
            invoiceNumber
        });
    } catch (err) {
        if (connection && transactionStarted) await connection.rollback();
        console.error('Subscribe error:', err);
        res.status(500).json({ success: false, message: 'Failed to submit payment. Please try again.' });
    } finally {
        if (connection) connection.release();
    }
});
// ============================================================
// POST /subscription/cancel — cancel current subscription
// ============================================================
router.post('/cancel', getShopContext, async (req, res) => {
    try {
        await pool.execute(`
            UPDATE subscriptions
            SET status = 'cancelled', updated_at = NOW()
            WHERE shop_id = ? AND status IN ('active', 'trialing')
        `, [req.shopId]);

        res.json({ success: true, message: 'Subscription cancelled' });
    } catch (err) {
        console.error('Cancel error:', err);
        res.status(500).json({ success: false, message: 'Failed to cancel' });
    }
});

// ============================================================
// GET /subscription/status — API for dashboard widget
// ============================================================
router.get('/status', getShopContext, async (req, res) => {
    try {
        const [subs] = await pool.execute(`
            SELECT s.status, s.ends_at, s.trial_ends_at, p.name AS plan_name, p.price
            FROM subscriptions s
            JOIN plans p ON s.plan_id = p.id
            WHERE s.shop_id = ?
            ORDER BY s.created_at DESC
            LIMIT 1
        `, [req.shopId]);

        const sub = subs[0] || null;
        const isActive = sub &&
            ['active', 'trialing'].includes(sub.status) &&
            (!(sub.ends_at || sub.trial_ends_at) ||
                new Date(sub.ends_at || sub.trial_ends_at) > new Date());

        res.json({
            success: true,
            hasActiveSubscription: isActive,
            subscription: sub,
            showNotice: !isActive,
            message: !isActive ? 'No active subscription found. Choose a plan to keep all features enabled.' : null
        });
    } catch (err) {
        console.error('Status error:', err);
        res.status(500).json({ success: false, message: 'Failed to check status' });
    }
});

module.exports = router;