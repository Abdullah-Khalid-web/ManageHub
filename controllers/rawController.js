const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const crypto = require('crypto');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

// ============================================================
// BRANCH HELPERS
// ============================================================
const isSuperAdmin = (req) => req.session.roleName === 'Super Admin';

// Returns { sql, args } for branch filtering.
// Super Admin OR no branchId => no filter (all branches).
// Otherwise => only home_branch_id (plus legacy NULL rows).
const branchScope = (req, alias = 'rm') => {
    if (isSuperAdmin(req) || !req.branchId) {
        return { sql: '', args: [] };
    }
    return {
        sql: ` AND (${alias}.branch_id = ? OR ${alias}.branch_id IS NULL)`,
        args: [req.branchId]
    };
};

// ============================================================
// MIDDLEWARE — shop + branch (mirrors getShopData)
// ============================================================
const getShopInfo = async (req, res, next) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    try {
        // Fetch shop_id, home_branch_id, role name in one go
        const [users] = await pool.execute(
            `SELECT u.shop_id, u.home_branch_id, r.role_name
             FROM users u
             LEFT JOIN roles r ON r.id = u.role_id
             WHERE u.id = ?`,
            [req.session.userId]
        );

        if (users.length === 0 || !users[0].shop_id) {
            return res.status(403).json({ success: false, message: 'Shop not found' });
        }

        req.shopId = users[0].shop_id;
        const userHomeBranchId = users[0].home_branch_id || null;
        const roleName = users[0].role_name || req.session.roleName || '';

        // Sync roleName into session if missing
        if (!req.session.roleName && roleName) req.session.roleName = roleName;

        // Super Admin => null (all branches). Everyone else => home branch.
        req.branchId = (roleName === 'Super Admin') ? null : userHomeBranchId;

        if (req.session.branchId !== userHomeBranchId) {
            req.session.branchId = userHomeBranchId;
        }

        // Load shop details
        const [shops] = await pool.execute(
            `SELECT s.*, bt.slug AS business_type_slug
             FROM shops s LEFT JOIN business_types bt ON bt.id = s.business_type_id
             WHERE s.id = ?`,
            [req.shopId]
        );

        if (shops.length > 0) {
            req.shop = {
                id: req.shopId,
                name: shops[0].name || 'My Shop',
                logo: shops[0].logo ? `/uploads/shop_logos/${shops[0].logo}` : null,
                currency: shops[0].currency || 'PKR',
                primary_color: shops[0].primary_color || '#007bff',
                secondary_color: shops[0].secondary_color || '#6c757d',
                business_type_slug: shops[0].business_type_slug
            };
        } else {
            req.shop = {
                id: req.shopId,
                name: 'My Shop',
                logo: null,
                currency: 'PKR',
                primary_color: '#007bff',
                secondary_color: '#6c757d',
                business_type_slug: null
            };
        }
        next();
    } catch (err) {
        console.error('Error in getShopInfo middleware:', err);
        res.status(500).json({
            success: false,
            message: 'Server error',
            details: err.message
        });
    }
};

// ============================================================
// DASHBOARD
// ============================================================
router.get('/', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const isApiCall = req.headers['content-type'] === 'application/json' || req.headers.accept?.includes('application/json') || req.xhr;

        const b = branchScope(req, 'rm');

        const [materialCount] = await pool.execute(
            `SELECT COUNT(*) as total FROM raw_materials rm
             WHERE rm.shop_id = ? AND rm.is_active = 1${b.sql}`,
            [req.shopId, ...b.args]
        );
        const [lowStockCount] = await pool.execute(
            `SELECT COUNT(*) as total FROM raw_materials rm
             WHERE rm.shop_id = ? AND rm.is_active = 1 AND rm.current_stock <= rm.min_stock_level AND rm.current_stock > 0${b.sql}`,
            [req.shopId, ...b.args]
        );
        const [criticalStockCount] = await pool.execute(
            `SELECT COUNT(*) as total FROM raw_materials rm
             WHERE rm.shop_id = ? AND rm.is_active = 1 AND rm.current_stock = 0${b.sql}`,
            [req.shopId, ...b.args]
        );

        const bm = branchScope(req, 'sm');
        const [batchesCount] = await pool.execute(
            `SELECT COUNT(*) as total FROM raw_material_stock_movements sm
             WHERE sm.shop_id = ? AND MONTH(sm.movement_date) = MONTH(CURDATE())${bm.sql}`,
            [req.shopId, ...bm.args]
        );

        const stats = {
            totalMaterials: materialCount[0].total,
            lowStockCount: lowStockCount[0].total,
            criticalStockCount: criticalStockCount[0].total,
            totalBatches: batchesCount[0].total
        };

        if (isApiCall) return res.json({ success: true, dashboardStats: stats });
        res.render('raw-materials/index', { title: 'Raw Materials', shop: req.shop, stats: stats });
    } catch (err) {
        res.status(500).render('error', { title: 'Error', message: 'Error loading page', shop: req.shop });
    }
});

// ============================================================
// DATATABLES — LIST
// ============================================================
router.post('/datatables', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const draw = parseInt(req.body.draw) || 1;
        const start = parseInt(req.body.start) || 0;
        const length = parseInt(req.body.length) || 10;
        let searchValue = req.body.search_val || '';
        let stockStatus = req.body.stock_status || '';

        const b = branchScope(req, 'rm');
        let baseQuery = `FROM raw_materials rm WHERE rm.shop_id = ? AND rm.is_active = 1${b.sql}`;
        let params = [req.shopId, ...b.args];

        if (searchValue) {
            baseQuery += ` AND (rm.name LIKE ? OR rm.sku LIKE ? OR rm.category LIKE ?)`;
            const searchLike = `%${searchValue}%`;
            params.push(searchLike, searchLike, searchLike);
        }
        if (stockStatus === 'low') baseQuery += ` AND rm.current_stock <= rm.min_stock_level AND rm.current_stock > 0`;
        else if (stockStatus === 'critical') baseQuery += ` AND rm.current_stock = 0`;
        else if (stockStatus === 'over') baseQuery += ` AND rm.current_stock > rm.max_stock_level`;

        const [countResult] = await pool.execute(
            `SELECT COUNT(*) as total FROM raw_materials rm WHERE rm.shop_id = ? AND rm.is_active = 1${b.sql}`,
            [req.shopId, ...b.args]
        );
        const totalRecords = countResult[0].total;

        const [filteredCount] = await pool.execute(`SELECT COUNT(*) as total ${baseQuery}`, params);
        const filteredRecords = filteredCount[0].total;

        const columns = ['rm.name', 'rm.sku', 'rm.category', 'rm.current_stock', 'rm.cost_price', 'rm.current_stock'];
        let orderBy = 'ORDER BY rm.name ASC';
        if (req.body.order && req.body.order.length > 0) {
            const colIndex = parseInt(req.body.order[0].column);
            const dir = req.body.order[0].dir.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
            if (columns[colIndex]) orderBy = `ORDER BY ${columns[colIndex]} ${dir}`;
        }

        const dataQuery = `
            SELECT rm.id, rm.name, rm.sku, rm.barcode, rm.category, rm.unit_of_measure, rm.current_stock, rm.cost_price, rm.is_sellable,
                   CASE WHEN rm.current_stock = 0 THEN 'critical' WHEN rm.current_stock <= rm.min_stock_level THEN 'low' WHEN rm.current_stock > rm.max_stock_level THEN 'over' ELSE 'normal' END as stock_status
            ${baseQuery} ${orderBy} LIMIT ? OFFSET ?
        `;
        const [rows] = await pool.execute(dataQuery, [...params, length, start]);

        res.json({ draw, recordsTotal: totalRecords, recordsFiltered: filteredRecords, data: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// CREATE MATERIAL — now saves branch_id
// ============================================================
router.post('/materials', requirePermissionOrAdmin('raw_materials.create'), getShopInfo, async (req, res) => {
    try {
        const { name, sku, barcode, category, description, unit_of_measure, min_stock_level, max_stock_level, cost_price, supplier_id, batch_tracking, expiry_tracking, is_sellable, is_active } = req.body;
        if (!name || !unit_of_measure) return res.status(400).json({ success: false, message: 'Name and unit are required' });

        // Super Admin creates shop-wide material (branch_id = NULL).
        // Regular user creates branch-scoped material.
        const branchId = isSuperAdmin(req) ? null : (req.branchId || null);

        await pool.execute(
            `INSERT INTO raw_materials (id, shop_id, branch_id, name, sku, barcode, category, description, unit_of_measure, current_stock, min_stock_level, max_stock_level, cost_price, supplier_id, batch_tracking, expiry_tracking, is_sellable, is_active, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
            [
                crypto.randomUUID(), req.shopId, branchId,
                name, sku || null, barcode || null, category || null, description || null,
                unit_of_measure,
                min_stock_level || 0, max_stock_level || 0, cost_price || 0,
                supplier_id || null,
                batch_tracking ? 1 : 0, expiry_tracking ? 1 : 0,
                is_sellable ? 1 : 0, is_active ? 1 : 0,
                req.session.userId
            ]
        );
        res.json({ success: true, message: 'Material added successfully' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ============================================================
// SINGLE STOCK MOVEMENT — stamps material's branch_id
// ============================================================
router.post('/batches', requirePermissionOrAdmin('raw_materials.stock'), getShopInfo, async (req, res) => {
    const connection = await pool.getConnection();
    try {
        const { raw_material_id, batch_number, movement_type, quantity, unit_cost, reference_type, notes, movement_date, expiry_date, supplier_id } = req.body;
        const qty = Number(quantity);
        const allowedReferences = {
            in: new Set(['purchase', 'transfer']),
            out: new Set(['production', 'waste', 'transfer']),
            adjustment: new Set(['adjustment']),
        };
        const movementDate = movement_date || new Date().toISOString().slice(0, 10);
        if (!raw_material_id || !allowedReferences[movement_type] || !Number.isFinite(qty) || qty === 0) {
            return res.status(400).json({ success: false, message: 'Choose a material, movement type, and non-zero quantity.' });
        }
        if (movement_type !== 'adjustment' && qty < 0) {
            return res.status(400).json({ success: false, message: 'Stock in and stock out quantities must be positive.' });
        }
        const referenceType = reference_type || (movement_type === 'in' ? 'purchase' : movement_type);
        if (!allowedReferences[movement_type].has(referenceType)) {
            return res.status(400).json({ success: false, message: 'Reference type does not match the movement.' });
        }
        const unitCostInput = unit_cost === undefined || unit_cost === '' ? 0 : Number(unit_cost);
        if (!Number.isFinite(unitCostInput) || unitCostInput < 0) {
            return res.status(400).json({ success: false, message: 'Unit cost must be a non-negative number.' });
        }
        if (supplier_id && movement_type !== 'in') {
            return res.status(400).json({ success: false, message: 'A supplier can only be attached to a stock purchase.' });
        }

        await connection.beginTransaction();

        const materialBranch = branchScope(req, 'rm');
        const [material] = await connection.execute(
            `SELECT cost_price, current_stock, branch_id FROM raw_materials rm
             WHERE rm.id = ? AND rm.shop_id = ? AND rm.is_active = 1${materialBranch.sql}
             FOR UPDATE`,
            [raw_material_id, req.shopId, ...materialBranch.args]
        );
        if (material.length === 0) {
            throw Object.assign(new Error('Material not found.'), { status: 404 });
        }

        if (supplier_id) {
            const [suppliers] = await connection.execute(
                `SELECT id FROM suppliers WHERE id = ? AND shop_id = ? AND status = 'active'`,
                [supplier_id, req.shopId]
            );
            if (!suppliers.length) throw Object.assign(new Error('Supplier not found.'), { status: 400 });
        }

        const finalUnitCost = movement_type === 'in' ? unitCostInput : Number(material[0].cost_price || 0);
        const total_cost = Math.abs(qty) * finalUnitCost;
        const movementId = crypto.randomUUID();
        const movementBranchId = material[0].branch_id || req.branchId || null;

        await connection.execute(
            `INSERT INTO raw_material_stock_movements (id, shop_id, branch_id, raw_material_id, batch_number, movement_type, quantity, unit_cost, total_cost, reference_type, notes, movement_date, expiry_date, supplier_id, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                movementId, req.shopId, movementBranchId,
                raw_material_id, batch_number || null, movement_type,
                qty, finalUnitCost, total_cost,
                referenceType,
                notes || null, movementDate, expiry_date || null,
                supplier_id || null, req.session.userId
            ]
        );

        const stockDelta = movement_type === 'in' ? qty : movement_type === 'out' ? -qty : qty;
        if (stockDelta < 0) {
            const [result] = await connection.execute(
                `UPDATE raw_materials SET current_stock = current_stock + ?
                 WHERE id = ? AND shop_id = ? AND current_stock >= ?`,
                [stockDelta, raw_material_id, req.shopId, Math.abs(stockDelta)]
            );
            if (!result.affectedRows) throw Object.assign(new Error('The adjustment would make stock negative.'), { status: 409 });
        } else {
            await connection.execute(
                `UPDATE raw_materials SET current_stock = current_stock + ?
                 WHERE id = ? AND shop_id = ?`,
                [stockDelta, raw_material_id, req.shopId]
            );
        }

        if (movement_type === 'in') {
            if (supplier_id) {
                await connection.execute(`UPDATE supplier_balance SET total_debit = total_debit + ? WHERE supplier_id = ? AND shop_id = ?`, [total_cost, supplier_id, req.shopId]);
            }
        }

        await connection.commit();
        res.json({ success: true, message: 'Movement recorded' });
    } catch (err) {
        await connection.rollback();
        res.status(err.status || 500).json({ success: false, message: err.message });
    } finally {
        connection.release();
    }
});

// ============================================================
// BULK STOCK MOVEMENT — stamps branch per row
// ============================================================
router.post('/batches/bulk', requirePermissionOrAdmin('raw_materials.stock'), getShopInfo, async (req, res) => {
    const connection = await pool.getConnection();
    try {
        const { batches } = req.body;
        if (!Array.isArray(batches) || batches.length === 0 || batches.length > 100) {
            return res.status(400).json({ success: false, message: 'Add between 1 and 100 stock entries.' });
        }

        await connection.beginTransaction();

        for (const b of batches) {
            const quantity = Number(b.quantity);
            const unitCost = Number(b.unit_cost);
            if (!b.raw_material_id || !Number.isFinite(quantity) || quantity <= 0 ||
                !Number.isFinite(unitCost) || unitCost < 0) {
                throw Object.assign(new Error('Each stock entry needs a material, positive quantity, and non-negative unit cost.'), { status: 400 });
            }
            const materialBranch = branchScope(req, 'rm');
            const [mat] = await connection.execute(
                `SELECT branch_id FROM raw_materials rm
                 WHERE rm.id = ? AND rm.shop_id = ? AND rm.is_active = 1${materialBranch.sql}
                 FOR UPDATE`,
                [b.raw_material_id, req.shopId, ...materialBranch.args]
            );
            if (mat.length === 0) {
                throw Object.assign(new Error('A selected raw material is not available in this shop or branch.'), { status: 400 });
            }
            if (b.supplier_id) {
                const [suppliers] = await connection.execute(
                    `SELECT id FROM suppliers WHERE id = ? AND shop_id = ? AND status = 'active'`,
                    [b.supplier_id, req.shopId]
                );
                if (!suppliers.length) throw Object.assign(new Error('A selected supplier is not active in this shop.'), { status: 400 });
            }

            const movementBranchId = mat[0].branch_id || req.branchId || null;
            const movementId = crypto.randomUUID();
            const total_cost = quantity * unitCost;

            await connection.execute(
                `INSERT INTO raw_material_stock_movements (id, shop_id, branch_id, raw_material_id, batch_number, movement_type, quantity, unit_cost, total_cost, reference_type, notes, movement_date, expiry_date, supplier_id, created_by)
                 VALUES (?, ?, ?, ?, ?, 'in', ?, ?, ?, 'purchase', ?, ?, ?, ?, ?)`,
                [
                    movementId, req.shopId, movementBranchId,
                    b.raw_material_id, b.batch_number || null,
                    quantity, unitCost, total_cost,
                    b.notes || 'Bulk Stock In',
                    b.movement_date || new Date().toISOString().slice(0, 10), b.expiry_date || null,
                    b.supplier_id || null, req.session.userId
                ]
            );

            await connection.execute(
                `UPDATE raw_materials SET current_stock = current_stock + ?
                 WHERE id = ? AND shop_id = ?`,
                [quantity, b.raw_material_id, req.shopId]
            );

            if (b.supplier_id) {
                await connection.execute(`UPDATE supplier_balance SET total_debit = total_debit + ? WHERE supplier_id = ? AND shop_id = ?`, [total_cost, b.supplier_id, req.shopId]);
            }
        }

        await connection.commit();
        res.json({ success: true, message: 'Bulk stock added successfully' });
    } catch (err) {
        await connection.rollback();
        res.status(err.status || 500).json({ success: false, message: err.message });
    } finally {
        connection.release();
    }
});

// ============================================================
// DROPDOWNS
// ============================================================
router.get('/materials/all', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const b = branchScope(req, 'rm');
        const [materials] = await pool.execute(
            `SELECT rm.id, rm.name FROM raw_materials rm
             WHERE rm.shop_id = ? AND rm.is_active = 1${b.sql}
             ORDER BY rm.name`,
            [req.shopId, ...b.args]
        );
        res.json({ success: true, data: materials });
    } catch (err) { res.status(500).json({ success: false, message: 'Error' }); }
});

router.get('/suppliers', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const b = branchScope(req, 's');
        const [suppliers] = await pool.execute(
            `SELECT s.id, s.name
             FROM suppliers s
             WHERE s.shop_id = ? AND s.status = 'active'${b.sql}
             ORDER BY s.name`,
            [req.shopId, ...b.args]
        );
        res.json({ success: true, data: suppliers });
    } catch (err) { res.status(500).json({ success: false, message: 'Error' }); }
});

// ============================================================
// LEDGER
// ============================================================
router.get('/materials/:id/ledger', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const b = branchScope(req, 'rm');
        const [material] = await pool.execute(
            `SELECT rm.name, rm.current_stock, rm.cost_price, rm.unit_of_measure
             FROM raw_materials rm
             WHERE rm.id = ? AND rm.shop_id = ?${b.sql}`,
            [req.params.id, req.shopId, ...b.args]
        );
        if (material.length === 0) return res.status(404).json({ success: false, message: 'Not found' });

        const [ledger] = await pool.execute(
            `SELECT sm.*, s.name as supplier_name FROM raw_material_stock_movements sm
             LEFT JOIN suppliers s ON sm.supplier_id = s.id
             WHERE sm.raw_material_id = ? AND sm.shop_id = ?
             ORDER BY sm.movement_date DESC, sm.created_at DESC`,
            [req.params.id, req.shopId]
        );

        const [summary] = await pool.execute(
            `SELECT SUM(CASE WHEN movement_type = 'in' OR (movement_type = 'adjustment' AND quantity > 0) THEN ABS(quantity) ELSE 0 END) as total_in,
                    SUM(CASE WHEN movement_type = 'out' OR (movement_type = 'adjustment' AND quantity < 0) THEN ABS(quantity) ELSE 0 END) as total_out
             FROM raw_material_stock_movements WHERE raw_material_id = ? AND shop_id = ?`,
            [req.params.id, req.shopId]
        );

        res.json({ success: true, data: { material: material[0], ledger: ledger, summary: summary[0] } });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ============================================================
// REPORTS PAGE
// ============================================================
router.get('/reports', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const bm = branchScope(req, 'sm');
        const brm = branchScope(req, 'rm');

        const [expiringCount] = await pool.execute(
            `SELECT COUNT(DISTINCT sm.raw_material_id) as total
             FROM raw_material_stock_movements sm
             WHERE sm.shop_id = ? AND sm.movement_type = 'in' AND sm.expiry_date IS NOT NULL
             AND sm.expiry_date <= DATE_ADD(CURDATE(), INTERVAL 30 DAY) AND sm.expiry_date >= CURDATE()${bm.sql}`,
            [req.shopId, ...bm.args]
        );
        const [outOfStock] = await pool.execute(
            `SELECT COUNT(*) as total FROM raw_materials rm WHERE rm.shop_id = ? AND rm.current_stock = 0${brm.sql}`,
            [req.shopId, ...brm.args]
        );
        const [todayUsage] = await pool.execute(
            `SELECT SUM(sm.quantity) as total FROM raw_material_stock_movements sm
             WHERE sm.shop_id = ? AND sm.movement_type = 'out' AND sm.reference_type <> 'transfer'
             AND DATE(sm.movement_date) = CURDATE()${bm.sql}`,
            [req.shopId, ...bm.args]
        );
        const [chartData] = await pool.execute(
            `SELECT DATE(sm.movement_date) as date,
                SUM(CASE WHEN sm.movement_type = 'in' OR (sm.movement_type = 'adjustment' AND sm.quantity > 0) THEN ABS(sm.quantity) ELSE 0 END) as total_in,
                SUM(CASE WHEN sm.movement_type = 'out' OR (sm.movement_type = 'adjustment' AND sm.quantity < 0) THEN ABS(sm.quantity) ELSE 0 END) as total_out
             FROM raw_material_stock_movements sm
             WHERE sm.shop_id = ? AND sm.movement_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)${bm.sql}
             GROUP BY DATE(sm.movement_date) ORDER BY date ASC`,
            [req.shopId, ...bm.args]
        );

        res.render('raw-materials/reports', {
            title: 'Raw Material Reports',
            shop: req.shop,
            stats: { expiringCount: expiringCount[0].total, outOfStock: outOfStock[0].total, todayUsage: todayUsage[0].total || 0 },
            chartData: JSON.stringify(chartData)
        });
    } catch (err) {
        res.status(500).render('error', { title: 'Error', message: 'Error loading reports', shop: req.shop });
    }
});

// ============================================================
// REPORT APIs
// ============================================================
router.post('/api/reports/today_usage', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const bm = branchScope(req, 'sm');
        const [rows] = await pool.execute(
            `SELECT sm.id, rm.name as material_name, sm.quantity, rm.unit_of_measure, sm.notes,
                    DATE_FORMAT(sm.created_at, '%h:%i %p') as time,
                    sm.reference_type
             FROM raw_material_stock_movements sm
             JOIN raw_materials rm ON sm.raw_material_id = rm.id
             WHERE sm.shop_id = ? AND sm.movement_type = 'out'
             AND sm.reference_type <> 'transfer'
             AND (DATE(sm.movement_date) = CURDATE() OR DATE(sm.created_at) = CURDATE())${bm.sql}
             ORDER BY sm.created_at DESC`,
            [req.shopId, ...bm.args]
        );
        res.json({ data: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/api/reports/expiring', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const bm = branchScope(req, 'sm');
        const [rows] = await pool.execute(
            `SELECT sm.id, rm.name, sm.batch_number, sm.expiry_date, DATEDIFF(sm.expiry_date, CURDATE()) as days_left, sm.quantity, s.name as supplier_name
             FROM raw_material_stock_movements sm
             JOIN raw_materials rm ON sm.raw_material_id = rm.id
             LEFT JOIN suppliers s ON sm.supplier_id = s.id
             WHERE sm.shop_id = ? AND sm.expiry_date IS NOT NULL AND sm.expiry_date <= DATE_ADD(CURDATE(), INTERVAL 60 DAY)${bm.sql}
             ORDER BY sm.expiry_date ASC`,
            [req.shopId, ...bm.args]
        );
        res.json({ data: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/api/reports/out_of_stock', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const b = branchScope(req, 'rm');
        const [rows] = await pool.execute(
            `SELECT rm.id, rm.name, rm.sku, rm.category, rm.unit_of_measure, rm.min_stock_level, rm.current_stock
             FROM raw_materials rm
             WHERE rm.shop_id = ? AND rm.current_stock <= 0 AND rm.is_active = 1${b.sql}
             ORDER BY rm.name ASC`,
            [req.shopId, ...b.args]
        );
        res.json({ data: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/api/reports/suppliers', requirePermissionOrAdmin('raw_materials.view'), getShopInfo, async (req, res) => {
    try {
        const bm = branchScope(req, 'sm');
        const [rows] = await pool.execute(
            `SELECT sm.id, s.name as supplier_name, rm.name as material_name, sm.quantity, sm.unit_cost, sm.total_cost, sm.movement_date, sm.batch_number
             FROM raw_material_stock_movements sm
             JOIN suppliers s ON sm.supplier_id = s.id
             JOIN raw_materials rm ON sm.raw_material_id = rm.id
             WHERE sm.shop_id = ? AND sm.movement_type = 'in'${bm.sql}
             ORDER BY sm.movement_date DESC LIMIT 100`,
            [req.shopId, ...bm.args]
        );
        res.json({ data: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;