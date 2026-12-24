const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

// ============================================================
// BRANCH HELPERS (same pattern as products.js)
// ============================================================
const isSuperAdmin = (req) => req.session.roleName === 'Super Admin';

const branchScope = (req, alias = 'p') => {
    if (isSuperAdmin(req) || !req.branchId) {
        return { sql: '', args: [] };
    }
    return {
        sql: ` AND (${alias}.branch_id = ? OR ${alias}.branch_id IS NULL)`,
        args: [req.branchId]
    };
};

// ============================================================
// MIDDLEWARE — shop + branch (same as products.js)
// ============================================================
const getShopDetails = async (req, res, next) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    try {
        req.shopId = req.session.shopId;

        const [users] = await pool.execute(
            `SELECT u.shop_id, u.home_branch_id, r.role_name
             FROM users u LEFT JOIN roles r ON r.id = u.role_id
             WHERE u.id = ?`,
            [req.session.userId]
        );

        if (users.length === 0 || !users[0].shop_id) {
            return res.status(403).json({ success: false, message: 'Shop not found' });
        }

        if (!req.shopId) {
            req.shopId = users[0].shop_id;
            req.session.shopId = req.shopId;
        }

        const userHomeBranchId = users[0].home_branch_id || null;
        const roleName = users[0].role_name || req.session.roleName || '';
        if (!req.session.roleName && roleName) req.session.roleName = roleName;

        req.branchId = (roleName === 'Super Admin') ? null : userHomeBranchId;

        const [shops] = await pool.execute('SELECT * FROM shops WHERE id = ?', [req.shopId]);

        if (shops.length > 0) {
            req.shop = {
                id: req.shopId,
                name: shops[0].name || 'My Shop',
                logo: shops[0].logo ? `/uploads/shop_logos/${shops[0].logo}` : null,
                address: shops[0].address || '',
                currency: shops[0].currency || 'PKR',
                primary_color: shops[0].primary_color || '#007bff',
                secondary_color: shops[0].secondary_color || '#6c757d'
            };
        } else {
            req.shop = {
                id: req.shopId,
                name: 'My Shop',
                logo: null,
                address: '',
                currency: 'PKR',
                primary_color: '#007bff',
                secondary_color: '#6c757d'
            };
        }
        next();
    } catch (err) {
        console.error('Error in getShopDetails middleware:', err);
        res.status(500).json({ success: false, message: 'Server error', details: err.message });
    }
};

// ============================================================
// SHARED QUERY — no UUID_TO_BIN, plain string IDs, branch-aware
// ============================================================
const buildAlertsQuery = (req) => {
    const b = branchScope(req, 'p');
    return {
        sql: `
            SELECT
                p.id, p.name, p.brand, p.category, p.size, p.sku,
                COALESCE(i.current_quantity, 0) as quantity,
                COALESCE(i.min_stock_level, 10) as min_stock_alert,
                CAST(COALESCE(i.avg_cost, 0) AS DECIMAL(10,2)) as buying_price,
                CAST(COALESCE(i.selling_price, 0) AS DECIMAL(10,2)) as selling_price,
                p.status
            FROM products p
            LEFT JOIN inventory i
                   ON i.product_id = p.id
                  AND i.shop_id = p.shop_id
                  AND (i.branch_id = p.branch_id OR i.branch_id IS NULL OR p.branch_id IS NULL)
            WHERE p.shop_id = ?${b.sql}
              AND p.status = 'active'
        `,
        args: [req.shopId, ...b.args]
    };
};

// ============================================================
// CATEGORIZE — shared by page + API
// ============================================================
const categorize = (products) => {
    const criticalAlerts = products.filter(p =>
        Number(p.quantity) === 0 || Number(p.quantity) < Number(p.min_stock_alert) / 2
    );
    const warningAlerts = products.filter(p =>
        Number(p.quantity) > 0 &&
        Number(p.quantity) >= Number(p.min_stock_alert) / 2 &&
        Number(p.quantity) <= Number(p.min_stock_alert)
    );
    const infoAlerts = products.filter(p =>
        Number(p.quantity) > Number(p.min_stock_alert) &&
        Number(p.quantity) <= Number(p.min_stock_alert) * 2
    );
    return { criticalAlerts, warningAlerts, infoAlerts };
};

// ============================================================
// GET /alerts — main page
// ============================================================
router.get('/', requirePermissionOrAdmin('products.view'), getShopDetails, async (req, res) => {
    try {
        const { sql, args } = buildAlertsQuery(req);
        const [products] = await pool.execute(
            `${sql} ORDER BY quantity ASC, p.name ASC`,
            args
        );

        const { criticalAlerts, warningAlerts, infoAlerts } = categorize(products);

        res.render('alerts/index', {
            title: 'Stock Alerts',
            criticalAlerts,
            warningAlerts,
            infoAlerts,
            criticalAlertsCount: criticalAlerts.length,
            warningAlertsCount: warningAlerts.length,
            infoAlertsCount: infoAlerts.length,
            totalProducts: products.length,
            shop: req.shop || {}
        });
    } catch (err) {
        console.error('Error fetching stock alerts:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'An error occurred while fetching stock alerts',
            shop: req.shop || {}
        });
    }
});

// ============================================================
// GET /alerts/api — AJAX JSON
// ============================================================
router.get('/api', requirePermissionOrAdmin('products.view'), getShopDetails, async (req, res) => {
    try {
        const { sql, args } = buildAlertsQuery(req);
        const [products] = await pool.execute(
            `${sql} ORDER BY quantity ASC, p.name ASC`,
            args
        );

        const { criticalAlerts, warningAlerts, infoAlerts } = categorize(products);

        res.json({
            success: true,
            data: {
                criticalAlerts,
                warningAlerts,
                infoAlerts,
                criticalCount: criticalAlerts.length,
                warningCount: warningAlerts.length,
                infoCount: infoAlerts.length,
                totalCount: products.length
            }
        });
    } catch (err) {
        console.error('Error fetching stock alerts API:', err);
        res.status(500).json({ success: false, message: 'Error fetching stock alerts' });
    }
});

// ============================================================
// GET /alerts/low-stock
// ============================================================
router.get('/low-stock', requirePermissionOrAdmin('products.view'), getShopDetails, async (req, res) => {
    try {
        const { sql, args } = buildAlertsQuery(req);
        const [products] = await pool.execute(
            `SELECT * FROM (${sql}) alert_products
             WHERE quantity <= min_stock_alert
             ORDER BY quantity ASC, name ASC`,
            args
        );

        res.render('alerts/low-stock', {
            title: 'Low Stock Products',
            products,
            productsCount: products.length,
            shop: req.shop || {}
        });
    } catch (err) {
        console.error('Error fetching low stock products:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'An error occurred while fetching low stock products',
            shop: req.shop || {}
        });
    }
});

// ============================================================
// GET /alerts/out-of-stock
// ============================================================
router.get('/out-of-stock', requirePermissionOrAdmin('products.view'), getShopDetails, async (req, res) => {
    try {
        const { sql, args } = buildAlertsQuery(req);
        const [products] = await pool.execute(
            `SELECT * FROM (${sql}) alert_products
             WHERE quantity = 0
             ORDER BY name ASC`,
            args
        );

        res.render('alerts/out-of-stock', {
            title: 'Out of Stock Products',
            products,
            productsCount: products.length,
            shop: req.shop || {}
        });
    } catch (err) {
        console.error('Error fetching out of stock products:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'An error occurred while fetching out of stock products',
            shop: req.shop || {}
        });
    }
});

module.exports = router;