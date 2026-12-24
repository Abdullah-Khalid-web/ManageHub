const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

// ============================================================
// MIDDLEWARE — shop + branch (same as products.js)
// ============================================================
const isSuperAdmin = (req) => req.session.roleName === 'Super Admin';

const branchScope = (req, alias = 'b') => {
    if (isSuperAdmin(req) || !req.branchId) {
        return { sql: '', args: [] };
    }
    return {
        sql: ` AND (${alias}.branch_id = ? OR ${alias}.branch_id IS NULL)`,
        args: [req.branchId]
    };
};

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
                currency: shops[0].currency || 'PKR',
                primary_color: shops[0].primary_color || '#007bff',
                secondary_color: shops[0].secondary_color || '#6c757d'
            };
        } else {
            req.shop = {
                id: req.shopId, name: 'My Shop', logo: null,
                currency: 'PKR', primary_color: '#007bff', secondary_color: '#6c757d'
            };
        }
        next();
    } catch (err) {
        console.error('Error in getShopDetails middleware:', err);
        res.status(500).json({ success: false, message: 'Server error', details: err.message });
    }
};

// ============================================================
// GET /activity — activity log page
// ============================================================
router.get('/', requirePermissionOrAdmin('dashboard.view'), getShopDetails, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const typeFilter = req.query.type || '';
        const search = (req.query.search || '').trim();
        const offset = (page - 1) * limit;

        // --- Build union query from all activity sources ---
        const bBills = branchScope(req, 'b');
        const bProducts = branchScope(req, 'p');
        const bCustomers = branchScope(req, 'c');

        let whereType = '';
        if (typeFilter) whereType = ` AND type = ?`;

        const typeArgs = typeFilter ? [typeFilter] : [];

        // ---- COUNT ----
        const countSql = `
            SELECT COUNT(*) as total FROM (
                -- Sales
                SELECT 'sale' as type, b.id, b.created_at, b.shop_id
                FROM bills b WHERE b.shop_id = ?${bBills.sql}
                UNION ALL
                -- Products added
                SELECT 'product' as type, p.id, p.created_at, p.shop_id
                FROM products p WHERE p.shop_id = ?${bProducts.sql}
                UNION ALL
                -- Customers added
                SELECT 'customer' as type, c.id, c.created_at, c.shop_id
                FROM customers c WHERE c.shop_id = ?${bCustomers.sql}
            ) AS unified
            WHERE 1=1${whereType}
        `;
        const countArgs = [
            req.shopId, ...bBills.args,
            req.shopId, ...bProducts.args,
            req.shopId, ...bCustomers.args,
            ...typeArgs
        ];
        const [countResult] = await pool.execute(countSql, countArgs);
        const totalItems = countResult[0].total;
        const totalPages = Math.ceil(totalItems / limit);

        // ---- ROWS (unified) ----
        const rowsSql = `
            SELECT * FROM (
                SELECT
                    'sale' as type,
                    b.id,
                    CONCAT('Sale completed — ', b.bill_number) as title,
                    COALESCE(b.customer_name, 'Walk-in Customer') as subject,
                    b.total_amount as amount,
                    b.payment_method as meta,
                    b.created_at as timestamp,
                    b.created_by as user_id
                FROM bills b
                WHERE b.shop_id = ?${bBills.sql}

                UNION ALL

                SELECT
                    'product' as type,
                    p.id,
                    CONCAT('Product added — ', p.name) as title,
                    COALESCE(p.sku, 'N/A') as subject,
                    NULL as amount,
                    p.category as meta,
                    p.created_at as timestamp,
                    NULL as user_id
                FROM products p
                WHERE p.shop_id = ?${bProducts.sql}

                UNION ALL

                SELECT
                    'customer' as type,
                    c.id,
                    CONCAT('Customer added — ', c.name) as title,
                    COALESCE(c.phone, '') as subject,
                    NULL as amount,
                    c.type as meta,
                    c.created_at as timestamp,
                    NULL as user_id
                FROM customers c
                WHERE c.shop_id = ?${bCustomers.sql}
            ) AS unified
            WHERE 1=1${whereType}
            ORDER BY timestamp DESC
            LIMIT ? OFFSET ?
        `;
        const rowsArgs = [
            req.shopId, ...bBills.args,
            req.shopId, ...bProducts.args,
            req.shopId, ...bCustomers.args,
            ...typeArgs,
            limit, offset
        ];
        const [activities] = await pool.execute(rowsSql, rowsArgs);

        // ---- STATS (last 30 days) ----
        const statsSql = `
            SELECT
                SUM(CASE WHEN type = 'sale' THEN 1 ELSE 0 END) as sales_count,
                SUM(CASE WHEN type = 'product' THEN 1 ELSE 0 END) as products_count,
                SUM(CASE WHEN type = 'customer' THEN 1 ELSE 0 END) as customers_count,
                COUNT(*) as total
            FROM (
                SELECT 'sale' as type, b.created_at
                FROM bills b WHERE b.shop_id = ?${bBills.sql}
                UNION ALL
                SELECT 'product' as type, p.created_at
                FROM products p WHERE p.shop_id = ?${bProducts.sql}
                UNION ALL
                SELECT 'customer' as type, c.created_at
                FROM customers c WHERE c.shop_id = ?${bCustomers.sql}
            ) as unified
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `;
        const statsArgs = [
            req.shopId, ...bBills.args,
            req.shopId, ...bProducts.args,
            req.shopId, ...bCustomers.args
        ];
        const [statsResult] = await pool.execute(statsSql, statsArgs);
        const stats = statsResult[0] || { sales_count: 0, products_count: 0, customers_count: 0, total: 0 };

        res.render('activity/index', {
            title: 'Activity Log',
            activities: activities || [],
            stats: {
                sales: parseInt(stats.sales_count || 0),
                products: parseInt(stats.products_count || 0),
                customers: parseInt(stats.customers_count || 0),
                total: parseInt(stats.total || 0)
            },
            pagination: {
                currentPage: page,
                totalPages,
                limit,
                totalItems
            },
            filters: {
                type: typeFilter,
                search
            },
            shop: req.shop
        });
    } catch (err) {
        console.error('Error loading activity:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'Failed to load activity log',
            shop: req.shop
        });
    }
});

// ============================================================
// GET /activity/api — JSON for dashboard widget
// ============================================================
router.get('/api', requirePermissionOrAdmin('dashboard.view'), getShopDetails, async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 10;
        const bBills = branchScope(req, 'b');
        const bProducts = branchScope(req, 'p');
        const bCustomers = branchScope(req, 'c');

        const [rows] = await pool.execute(`
            SELECT * FROM (
                SELECT
                    'sale' as type,
                    CONCAT('Sale completed — ', b.bill_number) as description,
                    b.created_at as timestamp
                FROM bills b WHERE b.shop_id = ?${bBills.sql}

                UNION ALL

                SELECT
                    'product' as type,
                    CONCAT('Product added — ', p.name) as description,
                    p.created_at as timestamp
                FROM products p WHERE p.shop_id = ?${bProducts.sql}

                UNION ALL

                SELECT
                    'customer' as type,
                    CONCAT('Customer added — ', c.name) as description,
                    c.created_at as timestamp
                FROM customers c WHERE c.shop_id = ?${bCustomers.sql}
            ) AS unified
            ORDER BY timestamp DESC
            LIMIT ?
        `, [
            req.shopId, ...bBills.args,
            req.shopId, ...bProducts.args,
            req.shopId, ...bCustomers.args,
            limit
        ]);

        res.json({ success: true, activities: rows });
    } catch (err) {
        console.error('Activity API error:', err);
        res.status(500).json({ success: false, message: 'Failed to load activity' });
    }
});

module.exports = router;