const { pool } = require('../db');

// ============================================================
// SHARED QUERY — active subscription lookup
// ============================================================
async function findActiveSubscription(shopId) {
    const [rows] = await pool.execute(`
        SELECT s.id, s.status, s.trial_ends_at, s.ends_at,
               s.plan_id, p.name AS plan_name, p.price, p.billing_cycle
        FROM subscriptions s
        JOIN plans p ON s.plan_id = p.id
        WHERE s.shop_id = ?
          AND s.status IN ('active', 'trialing')
          AND (COALESCE(s.ends_at, s.trial_ends_at) IS NULL
               OR COALESCE(s.ends_at, s.trial_ends_at) > NOW())
        ORDER BY s.created_at DESC
        LIMIT 1
    `, [shopId]);
    return rows[0] || null;
}

function isSuperAdminRole(roleName) {
    const normalizedRole = String(roleName || '')
        .toLowerCase()
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() === 'super admin';
    const compactRole = String(roleName || '').toLowerCase().replace(/[\s_-]+/g, '');
    return normalizedRole || compactRole === 'superadmin';
}

// ============================================================
// SIMPLE CHECK — used by routes that need subscription info inline
// ============================================================
async function checkSubscription(req, res, next) {
    const shopId = req.session.shopId;
    if (!shopId) {
        return res.status(403).json({ error: 'No shop found' });
    }

    try {
        const sub = await findActiveSubscription(shopId);

        if (!sub) {
            // No active subscription — treat as free tier
            req.subscription = { status: 'free' };
            req.hasActiveSubscription = false;
            return next();
        }

        req.subscription = sub;
        req.hasActiveSubscription = true;
        next();
    } catch (error) {
        console.error('Subscription check error:', error);
        // Fail open so app doesn't break
        req.subscription = { status: 'free' };
        req.hasActiveSubscription = false;
        next();
    }
}

// ============================================================
// HARD GATE — blocks access if no active subscription
// ============================================================
const requireSubscription = async (req, res, next) => {
    const exemptPaths = [
        '/subscription',
        '/subscription/plans',
        '/subscription/checkout',
        '/subscription/status',
        '/subscription/subscribe',
        '/subscription/cancel',
        '/logout',
        '/login',
        '/auth',
        '/register',
        '/payment-success'
    ];

    if (exemptPaths.some(p => req.path.startsWith(p))) {
        return next();
    }

    if (isSuperAdminRole(req.session.roleName)) {
        return next();
    }

    try {
        const shopId = req.session.shopId || req.shopId;
        if (!shopId) return res.redirect('/login');

        const sub = await findActiveSubscription(shopId);

        if (sub) {
            req.subscription = sub;
            req.hasActiveSubscription = true;
            return next();
        }

        // No active subscription — block
        if (req.path.startsWith('/api') ||
            req.xhr ||
            (req.headers.accept && req.headers.accept.includes('application/json'))) {
            return res.status(402).json({
                success: false,
                message: 'Subscription required',
                redirect: '/subscription/plans?required=1'
            });
        }

        return res.redirect('/subscription/plans?required=1');
    } catch (err) {
        console.error('requireSubscription error:', err);
        if (req.path.startsWith('/api') ||
            req.xhr ||
            (req.headers.accept && req.headers.accept.includes('application/json'))) {
            return res.status(503).json({
                success: false,
                message: 'Unable to verify subscription status. Please try again.'
            });
        }

        return res.status(503).render('error', {
            title: 'Subscription status unavailable',
            message: 'Unable to verify your subscription status. Please try again.'
        });
    }
};

// ============================================================
// SOFT ATTACH — attach info for display without blocking
// ============================================================
const attachSubscription = async (req, res, next) => {
    try {
        const shopId = req.session.shopId || req.shopId;
        if (!shopId) {
            req.subscription = null;
            req.hasActiveSubscription = false;
            return next();
        }

        const sub = await findActiveSubscription(shopId);

        if (sub) {
            req.subscription = sub;
            req.hasActiveSubscription = true;
        } else {
            // Get latest (possibly expired) sub for display
            const [rows] = await pool.execute(`
                SELECT s.id, s.status, s.ends_at, s.trial_ends_at,
                       s.plan_id, p.name AS plan_name
                FROM subscriptions s
                JOIN plans p ON s.plan_id = p.id
                WHERE s.shop_id = ?
                ORDER BY s.created_at DESC
                LIMIT 1
            `, [shopId]);

            req.subscription = rows[0] || null;
            req.hasActiveSubscription = false;
        }

        next();
    } catch (err) {
        console.error('attachSubscription error:', err);
        req.subscription = null;
        req.hasActiveSubscription = false;
        next();
    }
};

module.exports = {
    findActiveSubscription,
    requireSubscription,
    attachSubscription,
    checkSubscription
};