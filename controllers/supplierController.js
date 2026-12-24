const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');
const crypto = require('crypto');

// ==========================================
// MIDDLEWARE: Get shop + branch context
// home_branch_id is the SINGLE SOURCE OF TRUTH
// ==========================================
const getShopData = async (req, res, next) => {
    if (!req.session.shopId) {
        return res.status(403).json({ success: false, message: 'Shop not identified' });
    }

    try {
        // 1. Always fetch user's home_branch_id from DB (source of truth)
        let userHomeBranchId = null;
        if (req.session.userId) {
            const [users] = await pool.execute(
                'SELECT home_branch_id FROM users WHERE id = ?',
                [req.session.userId]
            );
            if (users.length > 0) {
                userHomeBranchId = users[0].home_branch_id || null;
            }
        }

        // 2. Sync session with DB value (in case it drifted)
        if (userHomeBranchId && req.session.branchId !== userHomeBranchId) {
            req.session.branchId = userHomeBranchId;
        }

        // 3. Super Admin / branches.all → no branch filter
        const hasAllBranches =
            req.session.roleName === 'Super Admin' ;

        // 4. Active branch — DB value is authoritative
        req.branchId = hasAllBranches ? null : userHomeBranchId;

        // 5. Debug (set DEBUG_BRANCH=1 in .env)
        if (process.env.DEBUG_BRANCH === '1') {
            console.log('[suppliers] shopId=%s branchId=%s (from users.home_branch_id) role=%s',
                req.session.shopId, req.branchId, req.session.roleName);
        }

        // 6. Shop info
        const [shops] = await pool.execute(
            'SELECT * FROM shops WHERE id = ?',
            [req.session.shopId]
        );

        if (shops.length > 0) {
            req.shop = {
                id: req.session.shopId,
                name: shops[0].name || 'My Shop',
                logo: shops[0].logo ? `/uploads/shop_logos/${shops[0].logo}` : null,
                currency: shops[0].currency || 'PKR',
                primary_color: shops[0].primary_color || '#e70d8d',
                secondary_color: shops[0].secondary_color || '#592d86'
            };
        } else {
            req.shop = {
                id: req.session.shopId,
                name: 'My Shop',
                logo: null,
                currency: 'PKR',
                primary_color: '#e70d8d',
                secondary_color: '#592d86'
            };
        }

        next();
    } catch (err) {
        console.error('Error in getShopData:', err);
        req.shop = {
            id: req.session.shopId,
            name: 'My Shop',
            logo: null,
            currency: 'PKR',
            primary_color: '#e70d8d',
            secondary_color: '#592d86'
        };
        req.branchId = req.session.branchId || null;
        next();
    }
};

// ==========================================
// HELPER: build branch filter safely
// ==========================================
function applyBranchFilter(req, alias = '') {
    const prefix = alias ? `${alias}.` : '';
    if (req.branchId) {
        return {
            clause: ` AND ${prefix}branch_id = ?`,
            params: [req.branchId]
        };
    }
    return { clause: '', params: [] };
}

// ==========================================
// 1. GET SUPPLIERS LISTING (MAIN PAGE)
// ==========================================
router.get('/', requirePermissionOrAdmin('suppliers.view'), getShopData, async (req, res) => {
    try {
        const bf = applyBranchFilter(req);

        // Distinct cities
        const [citiesResult] = await pool.execute(
            `SELECT DISTINCT city FROM suppliers 
             WHERE shop_id = ?${bf.clause} AND city IS NOT NULL AND city != ''`,
            [req.session.shopId, ...bf.params]
        );
        const cities = citiesResult.map(item => item.city);

        // Stats
        const [statsResult] = await pool.execute(
            `SELECT 
                COUNT(*) as total_suppliers,
                SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active_suppliers,
                SUM(CASE WHEN status = 'inactive' THEN 1 ELSE 0 END) as inactive_suppliers
             FROM suppliers WHERE shop_id = ?${bf.clause}`,
            [req.session.shopId, ...bf.params]
        );

        // Total payable
        const bfS = applyBranchFilter(req, 's');
        const [balanceResult] = await pool.execute(
            `SELECT SUM(sb.balance) as total_payable 
             FROM supplier_balance sb
             JOIN suppliers s ON s.id = sb.supplier_id
             WHERE sb.shop_id = ?${bfS.clause} 
               AND sb.balance > 0`,
            [req.session.shopId, ...bfS.params]
        );

        const stats = {
            total_suppliers: statsResult[0].total_suppliers || 0,
            active_suppliers: statsResult[0].active_suppliers || 0,
            inactive_suppliers: statsResult[0].inactive_suppliers || 0,
            total_payable: balanceResult[0].total_payable || 0
        };

        res.render('suppliers/index', {
            title: 'Suppliers',
            cities: cities,
            stats: stats,
            shop: req.shop || {}
        });
    } catch (err) {
        console.error('Error fetching suppliers page:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'An error occurred while fetching suppliers',
            shop: req.shop || {}
        });
    }
});

// ==========================================
// 2. POST DATATABLES (SERVER-SIDE)
// ==========================================
router.post('/datatables', requirePermissionOrAdmin('suppliers.view'), getShopData, async (req, res) => {
    try {
        const draw = parseInt(req.body.draw) || 1;
        const start = parseInt(req.body.start) || 0;
        const length = parseInt(req.body.length) || 10;
        const searchValue = req.body.search?.value || '';

        const bf = applyBranchFilter(req, 's');

        let baseQuery = `
            FROM suppliers s
            LEFT JOIN supplier_balance sb ON s.id = sb.supplier_id
            WHERE s.shop_id = ?${bf.clause}
        `;
        let params = [req.session.shopId, ...bf.params];

        // Search
        if (searchValue) {
            baseQuery += ` AND (s.name LIKE ? OR s.contact_person LIKE ? OR s.email LIKE ? OR s.phone LIKE ?)`;
            const searchLike = `%${searchValue}%`;
            params.push(searchLike, searchLike, searchLike, searchLike);
        }

        // Total (branch-scoped)
        const [countResult] = await pool.execute(
            `SELECT COUNT(*) as total FROM suppliers s 
             WHERE s.shop_id = ?${bf.clause}`,
            [req.session.shopId, ...bf.params]
        );
        const totalRecords = countResult[0].total;

        // Filtered
        const [filteredCount] = await pool.execute(
            `SELECT COUNT(*) as total ${baseQuery}`,
            params
        );
        const filteredRecords = filteredCount[0].total;

        // Sorting
        const columns = ['s.id', 's.name', 's.email', 's.city', 'sb.balance', 's.payment_terms', 's.status', 's.id'];
        let orderBy = 'ORDER BY s.created_at DESC';
        if (req.body.order && req.body.order[0]) {
            const colIndex = parseInt(req.body.order[0].column);
            const dir = req.body.order[0].dir.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
            if (columns[colIndex]) {
                orderBy = `ORDER BY ${columns[colIndex]} ${dir}`;
            }
        }

        const dataQuery = `
            SELECT 
                s.id, s.name, s.contact_person, s.email, s.phone,
                s.city, s.country, s.payment_terms, s.type, s.status, s.created_at,
                s.branch_id,
                COALESCE(sb.balance, 0) as balance
            ${baseQuery}
            ${orderBy}
            LIMIT ? OFFSET ?
        `;
        const [rows] = await pool.execute(dataQuery, [...params, parseInt(length), parseInt(start)]);

        res.json({
            draw: draw,
            recordsTotal: totalRecords,
            recordsFiltered: filteredRecords,
            data: rows
        });
    } catch (err) {
        console.error('DataTables Error:', err);
        res.status(500).json({ error: 'Failed to load data' });
    }
});

// ==========================================
// 3. LEDGER REPORT PAGE
// ==========================================
router.get('/reports/ledger', requirePermissionOrAdmin('suppliers.balance'), getShopData, async (req, res) => {
    try {
        const bf = applyBranchFilter(req);

        const [suppliers] = await pool.execute(
            `SELECT id, name, contact_person, phone, email
             FROM suppliers 
             WHERE shop_id = ?${bf.clause} AND status = 'active' 
             ORDER BY name ASC`,
            [req.session.shopId, ...bf.params]
        );

        res.render('suppliers/ledger-report', {
            title: 'Supplier Ledger Report',
            suppliers: suppliers,
            shop: req.shop || {}
        });
    } catch (err) {
        console.error('Error loading ledger report page:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'Error loading page: ' + err.message,
            shop: req.shop || {}
        });
    }
});

// ==========================================
// 3b. POST GENERATE LEDGER REPORT
// ==========================================
router.post('/reports/ledger/generate', requirePermissionOrAdmin('suppliers.balance'), getShopData, async (req, res) => {
    try {
        const draw = parseInt(req.body.draw) || 1;
        const start = parseInt(req.body.start) || 0;
        const length = parseInt(req.body.length) || 10;
        const searchValue = req.body.search?.value || '';
        const supplier_id = req.body.supplier_id;
        const start_date = req.body.start_date;
        const end_date = req.body.end_date;

        let baseQuery = `
            FROM supplier_transactions st
            JOIN suppliers s ON st.supplier_id = s.id
            LEFT JOIN users u ON st.created_by = u.id
            WHERE st.shop_id = ?
        `;
        let params = [req.session.shopId];

        // Branch scope via supplier's branch
        if (req.branchId) {
            baseQuery += ` AND s.branch_id = ?`;
            params.push(req.branchId);
        }

        if (supplier_id && supplier_id !== 'all') {
            baseQuery += ` AND st.supplier_id = ?`;
            params.push(supplier_id);
        }
        if (start_date) { baseQuery += ` AND DATE(st.created_at) >= ?`; params.push(start_date); }
        if (end_date) { baseQuery += ` AND DATE(st.created_at) <= ?`; params.push(end_date); }

        if (searchValue) {
            baseQuery += ` AND (s.name LIKE ? OR st.description LIKE ? OR st.reference_type LIKE ? OR u.name LIKE ?)`;
            const searchLike = `%${searchValue}%`;
            params.push(searchLike, searchLike, searchLike, searchLike);
        }

        const [countResult] = await pool.execute(`SELECT COUNT(*) as total ${baseQuery}`, params);
        const totalFiltered = countResult[0].total;

        const columns = ['st.created_at', 's.name', 'st.type', 'st.amount', 'st.description', 'st.reference_type', 'u.name'];
        let orderBy = 'ORDER BY st.created_at DESC';
        if (req.body.order && req.body.order[0]) {
            const colIndex = parseInt(req.body.order[0].column);
            const dir = req.body.order[0].dir.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
            if (columns[colIndex]) {
                orderBy = `ORDER BY ${columns[colIndex]} ${dir}`;
            }
        }

        const dataQuery = `
            SELECT 
                st.id, st.type, st.amount, st.description, st.reference_type, 
                DATE(st.created_at) as date, TIME(st.created_at) as time,
                u.name as created_by_name, s.name as supplier_name
            ${baseQuery}
            ${orderBy}
            LIMIT ? OFFSET ?
        `;
        const [transactions] = await pool.execute(dataQuery, [...params, parseInt(length), parseInt(start)]);

        const summaryQuery = `
            SELECT 
                COALESCE(COUNT(*), 0) as total_transactions,
                COALESCE(SUM(CASE WHEN st.type = 'debit' THEN st.amount ELSE 0 END), 0) as total_debit,
                COALESCE(SUM(CASE WHEN st.type = 'credit' THEN st.amount ELSE 0 END), 0) as total_credit,
                COALESCE(SUM(CASE WHEN st.type = 'debit' THEN st.amount ELSE 0 END), 0) 
                  - COALESCE(SUM(CASE WHEN st.type = 'credit' THEN st.amount ELSE 0 END), 0) as net_balance
            ${baseQuery}
        `;
        const [summary] = await pool.execute(summaryQuery, params);

        res.json({
            draw: draw,
            recordsTotal: totalFiltered,
            recordsFiltered: totalFiltered,
            data: transactions,
            summary: summary[0] || { total_transactions: 0, total_debit: 0, total_credit: 0, net_balance: 0 }
        });
    } catch (err) {
        console.error('Error generating ledger report:', err);
        res.status(500).json({ error: 'Failed to load report data' });
    }
});

// ==========================================
// 4. POST CREATE NEW SUPPLIER
// ==========================================
router.post('/', requirePermissionOrAdmin('suppliers.create'), getShopData, async (req, res) => {
    try {
        const {
            name, contact_person, email, phone, address, city, country,
            tax_number, payment_terms, account_number, bank_name, notes, type
        } = req.body;

        if (!name) {
            return res.status(400).json({ success: false, message: 'Supplier name is required' });
        }

        const branchId = req.branchId || req.session.branchId || null;
        if (!branchId) {
            return res.status(400).json({
                success: false,
                message: 'No active branch context. Please select a branch first.'
            });
        }

        const supplierId = crypto.randomUUID();

        await pool.execute(
            `INSERT INTO suppliers 
             (id, shop_id, branch_id, name, contact_person, email, phone, address, city, country,
              tax_number, payment_terms, account_number, bank_name, notes, type, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
            [
                supplierId, req.session.shopId, branchId, name,
                contact_person || null, email || null, phone || null,
                address || null, city || null, country || null,
                tax_number || null, payment_terms || null, account_number || null,
                bank_name || null, notes || null, type || 'both'
            ]
        );

        await pool.execute(
            `INSERT INTO supplier_balance (id, shop_id, supplier_id, total_debit, total_credit)
             VALUES (?, ?, ?, 0, 0)`,
            [crypto.randomUUID(), req.session.shopId, supplierId]
        );

        res.json({ success: true, message: 'Supplier added successfully', supplierId });
    } catch (err) {
        console.error('Error creating supplier:', err);
        res.status(500).json({ success: false, message: 'Error creating supplier' });
    }
});

// ==========================================
// 5. GET SUPPLIER FOR EDITING
// ==========================================
router.get('/:id/edit', requirePermissionOrAdmin('suppliers.view'), getShopData, async (req, res) => {
    try {
        const bf = applyBranchFilter(req);
        const params = [req.params.id, req.session.shopId, ...bf.params];

        const [suppliers] = await pool.execute(
            `SELECT 
                id, name, contact_person, email, phone, address, 
                city, country, tax_number, payment_terms, account_number, bank_name, 
                notes, type, status, branch_id
             FROM suppliers 
             WHERE id = ? AND shop_id = ?${bf.clause}`,
            params
        );

        if (suppliers.length === 0) {
            return res.status(404).json({ success: false, message: 'Supplier not found in this branch' });
        }

        res.json({ success: true, supplier: suppliers[0] });
    } catch (err) {
        console.error('Error fetching supplier for edit:', err);
        res.status(500).json({ success: false, message: 'Error loading supplier details' });
    }
});

// ==========================================
// 6. PUT UPDATE SUPPLIER
// ==========================================
router.put('/:id', requirePermissionOrAdmin('suppliers.edit'), getShopData, async (req, res) => {
    try {
        const {
            name, contact_person, email, phone, address, city, country,
            tax_number, payment_terms, account_number, bank_name, notes, type
        } = req.body;

        const bf = applyBranchFilter(req);
        const params = [
            name, contact_person || null, email || null, phone || null,
            address || null, city || null, country || null, tax_number || null,
            payment_terms || null, account_number || null, bank_name || null,
            notes || null, type || 'both', req.params.id, req.session.shopId,
            ...bf.params
        ];

        const [result] = await pool.execute(
            `UPDATE suppliers 
             SET name = ?, contact_person = ?, email = ?, phone = ?, address = ?, 
                 city = ?, country = ?, tax_number = ?, payment_terms = ?, 
                 account_number = ?, bank_name = ?, notes = ?, type = ?, updated_at = NOW()
             WHERE id = ? AND shop_id = ?${bf.clause}`,
            params
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: 'Supplier not found in this branch' });
        }

        res.json({ success: true, message: 'Supplier updated successfully' });
    } catch (err) {
        console.error('Error updating supplier:', err);
        res.status(500).json({ success: false, message: 'Error updating supplier' });
    }
});

// ==========================================
// 7. POST TOGGLE SUPPLIER STATUS
// ==========================================
router.post('/:id/toggle-status', requirePermissionOrAdmin('suppliers.edit'), getShopData, async (req, res) => {
    try {
        const bf = applyBranchFilter(req);
        const params = [req.params.id, req.session.shopId, ...bf.params];

        const [result] = await pool.execute(
            `UPDATE suppliers 
             SET status = CASE WHEN status = 'active' THEN 'inactive' ELSE 'active' END 
             WHERE id = ? AND shop_id = ?${bf.clause}`,
            params
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: 'Supplier not found in this branch' });
        }

        res.json({ success: true, message: 'Supplier status updated' });
    } catch (err) {
        console.error('Error toggling supplier status:', err);
        res.status(500).json({ success: false, message: 'Error toggling supplier status' });
    }
});

// ==========================================
// 8. GET SUPPLIER LEDGER (MODAL)
// ==========================================
router.get('/:id/ledger', requirePermissionOrAdmin('suppliers.balance'), getShopData, async (req, res) => {
    try {
        const supplierId = req.params.id;
        const page = parseInt(req.query.page) || 1;
        const limit = 20;
        const offset = (page - 1) * limit;

        const bf = applyBranchFilter(req);
        const supplierParams = [supplierId, req.session.shopId, ...bf.params];

        const [supplierInfo] = await pool.execute(
            `SELECT id, name, contact_person, phone, email
             FROM suppliers WHERE id = ? AND shop_id = ?${bf.clause}`,
            supplierParams
        );

        if (supplierInfo.length === 0) {
            return res.status(404).json({ success: false, message: 'Supplier not found in this branch' });
        }

        const [transactions] = await pool.execute(
            `SELECT 
                st.id, st.type, st.amount, st.description, 
                st.reference_type, st.reference_id, DATE(st.created_at) as date, 
                TIME(st.created_at) as time, u.name as created_by_name
             FROM supplier_transactions st
             LEFT JOIN users u ON st.created_by = u.id
             WHERE st.supplier_id = ? AND st.shop_id = ?
             ORDER BY st.created_at DESC LIMIT ? OFFSET ?`,
            [supplierId, req.session.shopId, limit, offset]
        );

        const [balanceInfo] = await pool.execute(
            `SELECT total_debit, total_credit, balance, updated_at
             FROM supplier_balance WHERE supplier_id = ? AND shop_id = ?`,
            [supplierId, req.session.shopId]
        );

        const [countResult] = await pool.execute(
            `SELECT COUNT(*) as total FROM supplier_transactions 
             WHERE supplier_id = ? AND shop_id = ?`,
            [supplierId, req.session.shopId]
        );

        const total = countResult[0].total;
        const totalPages = Math.ceil(total / limit);

        res.json({
            success: true,
            supplier: supplierInfo[0],
            transactions: transactions,
            balance: balanceInfo[0] || { total_debit: 0, total_credit: 0, balance: 0 },
            currentPage: page,
            totalPages: totalPages
        });
    } catch (err) {
        console.error('Error fetching supplier ledger:', err);
        res.status(500).json({ success: false, message: 'Error loading supplier ledger' });
    }
});

// ==========================================
// 9. POST ADD TRANSACTION (MODAL)
// ==========================================
router.post('/:id/transactions', requirePermissionOrAdmin('suppliers.payments'), getShopData, async (req, res) => {
    const connection = await pool.getConnection();
    try {
        const supplierId = req.params.id;
        const { type, amount, description, reference_type, reference_id } = req.body;

        if (!type || !amount || amount <= 0) {
            connection.release();
            return res.status(400).json({ success: false, message: 'Type and valid amount are required' });
        }

        const bf = applyBranchFilter(req);
        const supplierParams = [supplierId, req.session.shopId, ...bf.params];

        const [supplierCheck] = await connection.execute(
            `SELECT id FROM suppliers WHERE id = ? AND shop_id = ?${bf.clause}`,
            supplierParams
        );

        if (supplierCheck.length === 0) {
            connection.release();
            return res.status(404).json({ success: false, message: 'Supplier not found in this branch' });
        }

        await connection.beginTransaction();

        const transactionId = crypto.randomUUID();

        await connection.execute(
            `INSERT INTO supplier_transactions
             (id, shop_id, supplier_id, type, amount, description, reference_type, reference_id, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                transactionId, req.session.shopId, supplierId, type, parseFloat(amount),
                description || null, reference_type || 'other', reference_id || null, req.session.userId
            ]
        );

        const [existingBalance] = await connection.execute(
            `SELECT id FROM supplier_balance WHERE shop_id = ? AND supplier_id = ?`,
            [req.session.shopId, supplierId]
        );

        if (existingBalance.length === 0) {
            await connection.execute(
                `INSERT INTO supplier_balance (id, shop_id, supplier_id, total_debit, total_credit)
                 VALUES (?, ?, ?, ?, ?)`,
                [
                    crypto.randomUUID(), req.session.shopId, supplierId,
                    type === 'debit' ? parseFloat(amount) : 0,
                    type === 'credit' ? parseFloat(amount) : 0
                ]
            );
        } else if (type === 'debit') {
            await connection.execute(
                `UPDATE supplier_balance SET total_debit = total_debit + ?, updated_at = NOW()
                 WHERE shop_id = ? AND supplier_id = ?`,
                [parseFloat(amount), req.session.shopId, supplierId]
            );
        } else if (type === 'credit') {
            await connection.execute(
                `UPDATE supplier_balance SET total_credit = total_credit + ?, updated_at = NOW()
                 WHERE shop_id = ? AND supplier_id = ?`,
                [parseFloat(amount), req.session.shopId, supplierId]
            );
        }

        await connection.commit();
        res.json({ success: true, message: 'Transaction added successfully', transactionId });
    } catch (err) {
        await connection.rollback();
        console.error('Error adding transaction:', err);
        res.status(500).json({ success: false, message: 'Error adding transaction' });
    } finally {
        connection.release();
    }
});

module.exports = router;