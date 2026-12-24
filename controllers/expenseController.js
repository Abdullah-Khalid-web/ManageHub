const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const crypto = require('crypto');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

// ==========================================
// MIDDLEWARE: shop + branch context
// ==========================================
const getShopInfo = async (req, res, next) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    try {
        const [users] = await pool.execute(
            'SELECT shop_id, home_branch_id FROM users WHERE id = ?',
            [req.session.userId]
        );

        if (users.length === 0 || !users[0].shop_id) {
            return res.status(403).json({ success: false, message: 'Shop not found' });
        }

        req.shopId = users[0].shop_id;

        let userHomeBranchId = users[0].home_branch_id || null;
        if (userHomeBranchId && req.session.branchId !== userHomeBranchId) {
            req.session.branchId = userHomeBranchId;
        }

        const isPlatformSuperAdmin =
            req.session.roleName === 'Super Admin' && !req.shopId;

        req.branchId = isPlatformSuperAdmin ? null : userHomeBranchId;

        const [shops] = await pool.execute(
            'SELECT * FROM shops WHERE id = ?',
            [req.shopId]
        );

        req.shop = shops[0] ? {
            id: req.shopId,
            name: shops[0].name || 'My Shop',
            logo: shops[0].logo ? `/uploads/shop_logos/${shops[0].logo}` : null,
            currency: shops[0].currency || 'PKR',
            primary_color: shops[0].primary_color || '#e70d8d',
            secondary_color: shops[0].secondary_color || '#592d86'
        } : {
            id: req.shopId, name: 'My Shop', logo: null,
            currency: 'PKR', primary_color: '#e70d8d', secondary_color: '#592d86'
        };

        next();
    } catch (err) {
        console.error('Error in getShopInfo middleware:', err);
        res.status(500).json({ success: false, message: 'Server error', details: err.message });
    }
};

// ==========================================
// HELPER: branch filter
// ==========================================
function applyBranchFilter(req, alias = '') {
    const prefix = alias ? `${alias}.` : '';
    if (req.branchId) {
        return { clause: ` AND ${prefix}branch_id = ?`, params: [req.branchId] };
    }
    return { clause: '', params: [] };
}

const EXPENSE_CATEGORIES = [
    'Electricity', 'Water', 'Gas', 'Internet', 'Rent', 'Salaries',
    'Tea & Refreshments', 'Office Supplies', 'Maintenance', 'Transportation',
    'Marketing', 'Taxes', 'Insurance', 'Other'
];

// ==========================================
// GET /expenses — page shell (no row data here)
// ==========================================
router.get('/', requirePermissionOrAdmin('expenses.view'), getShopInfo, async (req, res) => {
    try {
        const bf = applyBranchFilter(req);

        // Summary stats only — rows are loaded via /datatables
        const [allTimeSummary] = await pool.execute(
            `SELECT COALESCE(SUM(amount), 0) AS total FROM expenses 
             WHERE shop_id = ?${bf.clause}`,
            [req.shopId, ...bf.params]
        );

        const [todaySummary] = await pool.execute(
            `SELECT COALESCE(SUM(amount), 0) AS total FROM expenses 
             WHERE shop_id = ?${bf.clause} AND expense_date = CURDATE()`,
            [req.shopId, ...bf.params]
        );

        const [monthSummary] = await pool.execute(
            `SELECT COALESCE(SUM(amount), 0) AS total FROM expenses 
             WHERE shop_id = ?${bf.clause} 
               AND YEAR(expense_date) = YEAR(CURDATE())
               AND MONTH(expense_date) = MONTH(CURDATE())`,
            [req.shopId, ...bf.params]
        );

        const [countResult] = await pool.execute(
            `SELECT COUNT(*) AS total FROM expenses 
             WHERE shop_id = ?${bf.clause}`,
            [req.shopId, ...bf.params]
        );

        res.render('expenses/index', {
            title: 'Shop Expenses',
            categories: EXPENSE_CATEGORIES,
            totalExpenses: allTimeSummary[0].total,
            todayTotal: todaySummary[0].total,
            monthTotal: monthSummary[0].total,
            totalRecords: countResult[0].total,
            shop: req.shop || {}
        });
    } catch (err) {
        console.error('Error fetching expenses page:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'An error occurred while fetching expenses',
            shop: req.shop || {}
        });
    }
});

// ==========================================
// POST /expenses/datatables — SERVER-SIDE
// ==========================================
router.post('/datatables', requirePermissionOrAdmin('expenses.view'), getShopInfo, async (req, res) => {
    try {
        const draw   = parseInt(req.body.draw)   || 1;
        const start  = parseInt(req.body.start)  || 0;
        const length = parseInt(req.body.length) || 10;

        // Search
        const searchValue = req.body.search?.value || '';

        // Custom filters (from dropdowns)
        const filterCategory = req.body.category       || 'all';
        const filterMethod   = req.body.payment_method || 'all';
        const filterFrom     = req.body.date_from      || null;
        const filterTo       = req.body.date_to        || null;

        const bf = applyBranchFilter(req, 'e');

        let whereClause = 'WHERE e.shop_id = ?' + bf.clause;
        let params = [req.shopId, ...bf.params];

        // Custom filters
        if (filterCategory !== 'all') {
            whereClause += ' AND e.category = ?';
            params.push(filterCategory);
        }
        if (filterMethod !== 'all') {
            whereClause += ' AND e.payment_method = ?';
            params.push(filterMethod);
        }
        if (filterFrom) {
            whereClause += ' AND e.expense_date >= ?';
            params.push(filterFrom);
        }
        if (filterTo) {
            whereClause += ' AND e.expense_date <= ?';
            params.push(filterTo);
        }

        // Search (description, category, receipt, created_by name)
        if (searchValue) {
            whereClause += ' AND (e.description LIKE ? OR e.category LIKE ? OR e.receipt_number LIKE ? OR u.name LIKE ?)';
            const like = `%${searchValue}%`;
            params.push(like, like, like, like);
        }

        // Total (branch-scoped, no filters) — recordsTotal
        const [totalRows] = await pool.execute(
            `SELECT COUNT(*) AS total FROM expenses e
             WHERE e.shop_id = ?${bf.clause}`,
            [req.shopId, ...bf.params]
        );
        const totalRecords = totalRows[0].total;

        // Filtered — recordsFiltered
        const [filteredRows] = await pool.execute(
            `SELECT COUNT(*) AS total 
             FROM expenses e
             LEFT JOIN users u ON e.created_by = u.id
             ${whereClause}`,
            params
        );
        const filteredRecords = filteredRows[0].total;

        // Sorting
        const columns = [
            'e.expense_date',   // 0 Date
            'e.category',       // 1 Category
            'e.description',    // 2 Description
            'e.amount',         // 3 Amount
            'e.payment_method', // 4 Payment
            'u.name',           // 5 Added By
            'e.receipt_number', // 6 Receipt
            'e.id'              // 7 Actions (not sortable)
        ];

        let orderBy = 'ORDER BY e.expense_date DESC, e.created_at DESC';
        if (req.body.order && req.body.order[0]) {
            const idx = parseInt(req.body.order[0].column);
            const dir = req.body.order[0].dir?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
            if (columns[idx] && idx !== 7) {
                orderBy = `ORDER BY ${columns[idx]} ${dir}`;
            }
        }

        // Fetch rows
        const [rows] = await pool.execute(
            `SELECT 
                e.id, e.category, e.description, e.amount,
                e.expense_date, e.payment_method, e.receipt_number,
                e.created_at, e.branch_id,
                u.id AS created_by_id, u.name AS created_by_name
             FROM expenses e
             LEFT JOIN users u ON e.created_by = u.id
             ${whereClause}
             ${orderBy}
             LIMIT ? OFFSET ?`,
            [...params, parseInt(length), parseInt(start)]
        );

        res.json({
            draw,
            recordsTotal: totalRecords,
            recordsFiltered: filteredRecords,
            data: rows
        });
    } catch (err) {
        console.error('Expenses DataTables error:', err);
        res.status(500).json({ error: 'Failed to load data' });
    }
});

// ==========================================
// POST /expenses — create
// ==========================================
router.post('/', requirePermissionOrAdmin('expenses.create'), getShopInfo, async (req, res) => {
    try {
        const { category, description, amount, expense_date, payment_method, receipt_number } = req.body;

        if (!category || !description || !amount || !expense_date) {
            return res.status(400).json({
                success: false,
                message: 'Category, description, amount, and date are required'
            });
        }

        const parsedAmount = parseFloat(amount);
        if (isNaN(parsedAmount) || parsedAmount <= 0) {
            return res.status(400).json({ success: false, message: 'Amount must be a positive number' });
        }
        if (!EXPENSE_CATEGORIES.includes(category)) {
            return res.status(400).json({ success: false, message: 'Invalid category' });
        }

        const branchId = req.branchId || req.session.branchId || null;
        if (!branchId) {
            return res.status(400).json({
                success: false,
                message: 'No active branch context. Please select a branch first.'
            });
        }

        const expenseId = crypto.randomUUID();

        await pool.execute(
            `INSERT INTO expenses 
             (id, shop_id, branch_id, category, description, amount, expense_date, payment_method, receipt_number, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                expenseId, req.shopId, branchId, category,
                description.trim(), parsedAmount, expense_date,
                payment_method || 'cash', receipt_number || null,
                req.session.userId
            ]
        );

        res.json({ success: true, message: 'Expense added successfully', expenseId });
    } catch (err) {
        console.error('Error creating expense:', err);
        res.status(500).json({ success: false, message: 'Error creating expense' });
    }
});

// ==========================================
// DELETE /expenses/:id
// ==========================================
router.delete('/:id', requirePermissionOrAdmin('expenses.delete'), getShopInfo, async (req, res) => {
    try {
        const expenseId = req.params.id;
        const bf = applyBranchFilter(req);

        const [expenses] = await pool.execute(
            `SELECT id FROM expenses WHERE id = ? AND shop_id = ?${bf.clause}`,
            [expenseId, req.shopId, ...bf.params]
        );

        if (expenses.length === 0) {
            return res.status(404).json({ success: false, message: 'Expense not found in this branch' });
        }

        await pool.execute(`DELETE FROM expenses WHERE id = ?`, [expenseId]);

        res.json({ success: true, message: 'Expense deleted successfully' });
    } catch (err) {
        console.error('Error deleting expense:', err);
        res.status(500).json({ success: false, message: 'Error deleting expense' });
    }
});

module.exports = router;