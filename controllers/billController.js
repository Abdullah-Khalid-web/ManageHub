const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const crypto = require('crypto');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

const generateUUID = () => crypto.randomUUID();

// ============================================================
// BRANCH HELPERS — same pattern as products.js
// ============================================================
const isSuperAdmin = (req) => req.session.roleName === 'Super Admin';

const branchScope = (req, alias = 'b') => {
    if (isSuperAdmin(req) || !req.branchId) return { sql: '', args: [] };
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
             WHERE u.id = ?`, [req.session.userId]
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
        if (req.session.branchId !== userHomeBranchId) req.session.branchId = userHomeBranchId;

        const [shops] = await pool.execute(
            `SELECT s.*, bt.slug AS business_type_slug
             FROM shops s LEFT JOIN business_types bt ON bt.id = s.business_type_id
             WHERE s.id = ?`,
            [req.shopId]
        );
        req.businessTypeSlug = shops[0]?.business_type_slug || null;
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
                id: req.shopId, name: 'My Shop', logo: null,
                currency: 'PKR', primary_color: '#007bff',                 secondary_color: '#6c757d',
                business_type_slug: null
            };
        }
        next();
    } catch (err) {
        console.error('Error in getShopDetails middleware:', err);
        res.status(500).json({ success: false, message: 'Server error', details: err.message });
    }
};

const requireRetailBusiness = (req, res, next) => {
    if (req.businessTypeSlug === 'restaurant') {
        return res.status(403).json({
            success: false,
            message: 'Restaurant orders must be created through the restaurant POS.'
        });
    }
    next();
};

// ============================================================
// GET /bills — POS (search-only, no product grid)
// ============================================================
router.get('/', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        const bp = branchScope(req, 'p');

        // Only categories for the filter dropdown
        const [catRows] = await pool.execute(`
            SELECT DISTINCT p.category
            FROM products p
            WHERE p.shop_id = ? AND p.status = 'active'
              AND p.category IS NOT NULL AND p.category <> ''${bp.sql}
            ORDER BY p.category ASC
        `, [req.shopId, ...bp.args]);

        let tables = [];
        if (req.businessTypeSlug === 'restaurant') {
            const tableBranch = branchScope(req, 't');
            [tables] = await pool.execute(
                `SELECT t.id, t.name, t.seats, t.status
                 FROM restaurant_tables t
                 WHERE t.shop_id = ? AND t.status = 'available'${tableBranch.sql}
                 ORDER BY t.name`,
                [req.shopId, ...tableBranch.args]
            );
        }

        res.render('bills/index', {
            title: req.businessTypeSlug === 'restaurant' ? 'Restaurant POS' : 'POS',
            categories: catRows.map(r => r.category),
            tables,
            shop: req.shop
        });
    } catch (err) {
        console.error('Error loading POS:', err);
        res.status(500).render('error', { message: 'Failed to load POS', shop: req.shop });
    }
});

// ============================================================
// GET /bills/all — separate bills list page
// ============================================================
router.get('/all', requirePermissionOrAdmin('bills.view'), getShopDetails, requireRetailBusiness, async (req, res) => {
    try {
        const b = branchScope(req, 'b');
        const [recentBills] = await pool.execute(`
            SELECT b.id, b.bill_number, b.customer_name, b.customer_phone,
                   b.total_amount, b.paid_amount, b.due_amount,
                   COALESCE(b.change_amount, 0) as change_amount,
                   b.payment_method, b.created_at,
                   (SELECT COUNT(*) FROM bill_items bi WHERE bi.bill_id = b.id) as item_count,
                   (SELECT COUNT(*) FROM bill_items bi WHERE bi.bill_id = b.id AND bi.type = 'return') as return_count
            FROM bills b
            WHERE b.shop_id = ?${b.sql}
            ORDER BY b.created_at DESC
            LIMIT 200
        `, [req.shopId, ...b.args]);

        res.render('bills/all', {
            title: 'All Bills',
            bills: recentBills || [],
            shop: req.shop
        });
    } catch (err) {
        console.error('Error loading bills list:', err);
        res.status(500).render('error', { message: 'Failed to load bills', shop: req.shop });
    }
});
// ============================================================
// POST /bills/api/search — product search (barcode, name, sku, category)
// ============================================================
router.post('/api/search', requirePermissionOrAdmin('bills.view'), getShopDetails, requireRetailBusiness, async (req, res) => {
    try {
        const { q = '', category = '' } = req.body;
        const bp = branchScope(req, 'p');

        let sql = `
            SELECT p.id, p.name, p.sku, p.barcode, p.brand, p.category,
                   COALESCE(i.selling_price, 0) as selling_price,
                   COALESCE(i.current_quantity, 0) as quantity
            FROM products p
            LEFT JOIN inventory i ON p.id = i.product_id
            WHERE p.shop_id = ?${bp.sql} AND p.status = 'active'
        `;
        const params = [req.shopId, ...bp.args];

        if (category) {
            sql += ` AND p.category = ?`;
            params.push(category);
        }

        if (q) {
            const like = `%${q}%`;
            sql += ` AND (p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.brand LIKE ?)`;
            params.push(like, like, like, like);
        }

        sql += ` ORDER BY p.name ASC LIMIT 30`;
        const [rows] = await pool.execute(sql, params);

        // If exact barcode/SKU match, put it first
        if (q) {
            const exact = rows.findIndex(r =>
                (r.barcode && r.barcode.toLowerCase() === q.toLowerCase()) ||
                (r.sku && r.sku.toLowerCase() === q.toLowerCase())
            );
            if (exact > 0) {
                const [item] = rows.splice(exact, 1);
                rows.unshift(item);
            }
        }

        res.json({ success: true, products: rows });
    } catch (err) {
        console.error('Error searching products:', err);
        res.status(500).json({ success: false, message: 'Search failed' });
    }
});

// ============================================================
// POST /bills — create bill with mixed sale + return items
// ============================================================
router.post('/', requirePermissionOrAdmin('bills.create'), getShopDetails, requireRetailBusiness, async (req, res) => {
    const userId = req.session.userId;
    const {
        customer_id, save_customer,
        customer_name, customer_phone, payment_method,
        paid_amount, notes, items, tax_amount, discount
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'No items in transaction' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();

        const productIds = [...new Set(items.map(i => i.productId).filter(id => id && id.length === 36))];
        if (productIds.length === 0) throw new Error('No valid product IDs');

        const placeholders = productIds.map(() => '?').join(',');
        const [products] = await connection.execute(`
            SELECT p.id, p.name, COALESCE(i.current_quantity, 0) as quantity,
                   COALESCE(i.selling_price, 0) as selling_price
            FROM products p
            LEFT JOIN inventory i ON p.id = i.product_id
            WHERE p.id IN (${placeholders}) AND p.shop_id = ? AND p.status = 'active'
        `, [...productIds, req.shopId]);

        if (products.length === 0) throw new Error('No valid products found');
        const productMap = new Map(products.map(p => [p.id, p]));

        // Stock validation for sale items only
        for (const item of items) {
            if (item.type === 'return') continue;
            const p = productMap.get(item.productId);
            if (!p) throw new Error(`Product not found: ${item.name}`);
            if (p.quantity < item.quantity) {
                throw new Error(`Insufficient stock for ${item.name}. Available: ${p.quantity}`);
            }
        }

        // Subtotals
        let salesSubtotal = 0, returnsSubtotal = 0;
        for (const item of items) {
            const p = productMap.get(item.productId);
            const unitPrice = Number(p ? p.selling_price : item.price) || 0;
            const lineTotal = unitPrice * item.quantity - (item.discount || 0);
            if (item.type === 'return') returnsSubtotal += lineTotal;
            else salesSubtotal += lineTotal;
        }

        const subtotal = salesSubtotal - returnsSubtotal;
        const totalDiscount = parseFloat(discount) || 0;
        const tax = parseFloat(tax_amount) || 0;
        const total = subtotal - totalDiscount + tax;

        // ============ FIXED: paid / due / change ============
        const paid = parseFloat(paid_amount) || 0;

        // When customer overpays (paid > total), excess is CHANGE, not negative due.
        // When customer underpays (paid < total), shortfall is DUE.
        // For pure returns (total < 0), "paid" = refund given; due = amount still owed to customer.
        let change = 0;
        let due = 0;

        if (total >= 0) {
            // Normal sale / sale+return net positive
            if (paid >= total) {
                change = paid - total;   // give back to customer
                due = 0;
            } else {
                due = total - paid;      // customer still owes
                change = 0;
            }
        } else {
            // Pure return (net negative) — total is negative, refund = |total|
            const refundNeeded = Math.abs(total);
            if (paid >= refundNeeded) {
                // Cashier refunded more than owed → difference is change back from customer
                change = paid - refundNeeded;
                due = 0;
            } else {
                // Cashier refunded less → shop still owes customer
                due = refundNeeded - paid;
                change = 0;
            }
        }
        // =====================================================

        const billNumber = 'INV-' + new Date().getFullYear() + '-' + Math.floor(1000 + Math.random() * 9000);
        const billId = generateUUID();
        const billBranchId = isSuperAdmin(req) ? null : (req.branchId || null);

        // Customer resolution (unchanged)
        let customerId = customer_id || null;
        const cleanPhone = (customer_phone || '').trim();
        const wantSave = save_customer === true || save_customer === 'true';

        if (wantSave && cleanPhone) {
            const bc = branchScope(req, 'c');
            const [existing] = await connection.execute(`
                SELECT c.id FROM customers c
                WHERE c.shop_id = ?${bc.sql} AND c.phone = ?
                LIMIT 1
            `, [req.shopId, ...bc.args, cleanPhone]);

            if (existing.length > 0) {
                customerId = existing[0].id;
            } else {
                customerId = generateUUID();
                const custBranch = isSuperAdmin(req) ? null : (req.branchId || null);
                await connection.execute(`
                    INSERT INTO customers
                    (id, shop_id, branch_id, name, phone, type, is_pos_customer, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, 'regular', 1, NOW(), NOW())
                `, [
                    customerId, req.shopId, custBranch,
                    (customer_name || '').trim() || 'Walk-in Customer',
                    cleanPhone
                ]);
            }
        }

        // Insert bill — now includes change_amount
        await connection.execute(`
            INSERT INTO bills
            (id, shop_id, branch_id, customer_id, bill_number, customer_name, customer_phone,
             subtotal, discount, tax, total_amount, paid_amount, due_amount, change_amount,
             payment_method, notes, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
        `, [
            billId, req.shopId, billBranchId, customerId, billNumber,
            customer_name || 'Walk-in Customer', customer_phone || '',
            subtotal, totalDiscount, tax, total, paid, due, change,
            payment_method || 'cash', notes || '', userId || null
        ]);

        // Insert bill_items + inventory (unchanged from previous version)
        for (const item of items) {
            const p = productMap.get(item.productId);
            const unitPrice = Number(p ? p.selling_price : item.price) || 0;
            const itemType = item.type === 'return' ? 'return' : 'sale';
            const lineTotal = unitPrice * item.quantity - (item.discount || 0);
            const signedTotal = itemType === 'return' ? -lineTotal : lineTotal;

            await connection.execute(`
                INSERT INTO bill_items
                (id, shop_id, branch_id, bill_id, product_id, quantity,
                 unit_price, total_price, type, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
            `, [
                generateUUID(), req.shopId, billBranchId, billId,
                item.productId, item.quantity, unitPrice, signedTotal, itemType
            ]);

            if (itemType === 'sale') {
                await connection.execute(`
                    UPDATE inventory SET current_quantity = current_quantity - ?, updated_at = NOW()
                    WHERE product_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)
                `, [item.quantity, item.productId, req.shopId, billBranchId]);
            } else {
                await connection.execute(`
                    UPDATE inventory SET current_quantity = current_quantity + ?, updated_at = NOW()
                    WHERE product_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)
                `, [item.quantity, item.productId, req.shopId, billBranchId]);
            }
        }

        if (customerId) {
            await connection.execute(`
                UPDATE customers
                SET total_spent = GREATEST(0, total_spent + ?),
                    total_bills = total_bills + 1,
                    last_purchase_at = NOW(),
                    updated_at = NOW()
                WHERE id = ? AND shop_id = ?
            `, [subtotal, customerId, req.shopId]);
        }

        await connection.commit();

        const receiptItems = items.map(item => {
            const p = productMap.get(item.productId);
            const unitPrice = Number(p ? p.selling_price : item.price) || 0;
            const itemType = item.type === 'return' ? 'return' : 'sale';
            const lineTotal = unitPrice * item.quantity - (item.discount || 0);
            return {
                name: item.name,
                quantity: item.quantity,
                unit_price: unitPrice,
                discount: item.discount || 0,
                total_price: itemType === 'return' ? -lineTotal : lineTotal,
                type: itemType
            };
        });

        const hasReturns = items.some(i => i.type === 'return');
        const hasSales = items.some(i => i.type !== 'return');

        res.json({
            success: true,
            billId,
            billNumber,
            currency: req.shop.currency,
            transaction_type: hasReturns && hasSales ? 'mixed' : hasReturns ? 'return' : 'sale',
            receipt: {
                bill_number: billNumber,
                customer_name: customer_name || 'Walk-in Customer',
                customer_phone: customer_phone || '',
                subtotal,
                discount: totalDiscount,
                tax,
                total_amount: total,
                paid_amount: paid,
                due_amount: due,          // non-negative
                change_amount: change,    // non-negative
                payment_method: payment_method || 'cash',
                created_at: new Date().toISOString(),
                items: receiptItems,
                shop: { name: req.shop.name, currency: req.shop.currency }
            },
            message: hasReturns && hasSales ? 'Sale with return processed'
                : hasReturns ? 'Return processed' : 'Sale completed'
        });
    } catch (err) {
        if (connection) await connection.rollback();
        console.error('Error creating bill:', err);
        res.status(500).json({ success: false, message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// ============================================================
// GET /bills/:id/items — for reprint
// ============================================================
router.get('/:id/items', requirePermissionOrAdmin('bills.view'), getShopDetails, requireRetailBusiness, async (req, res) => {
    try {
        const billId = req.params.id;
        const b = branchScope(req, 'b');

        const [billRows] = await pool.execute(`
            SELECT b.id, b.bill_number, b.customer_name, b.customer_phone,
                   b.subtotal, b.discount, b.tax, b.total_amount,
                   b.paid_amount, b.due_amount, b.payment_method, b.created_at
            FROM bills b WHERE b.id = ? AND b.shop_id = ?${b.sql}
        `, [billId, req.shopId, ...b.args]);

        if (billRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Bill not found' });
        }

        const [items] = await pool.execute(`
            SELECT bi.*, p.name as product_name
            FROM bill_items bi
            LEFT JOIN products p ON bi.product_id = p.id
            WHERE bi.bill_id = ? AND bi.shop_id = ?
        `, [billId, req.shopId]);

        res.json({
            success: true,
            bill: { ...billRows[0], items },
            shop: { name: req.shop.name, currency: req.shop.currency }
        });
    } catch (err) {
        console.error('Error loading bill:', err);
        res.status(500).json({ success: false, message: 'Failed to load bill' });
    }
});

// ============================================================
// CRM — customer lookup by phone (branch-scoped)
// GET /bills/api/customers/lookup?phone=...
// ============================================================
router.get('/api/customers/lookup', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        const phone = (req.query.phone || '').trim();
        if (!phone) return res.json({ success: true, customers: [] });

        const bc = branchScope(req, 'c');
        // Match exact OR suffix (last 7+ digits) so "+92 300..." matches "0300..."
        const digits = phone.replace(/\D/g, '');
        const tail = digits.slice(-7);

        const [rows] = await pool.execute(`
            SELECT c.id, c.name, c.phone, c.email, c.address, c.city,
                   c.type, c.discount, c.credit_limit,
                   c.total_spent, c.total_bills, c.last_purchase_at
            FROM customers c
            WHERE c.shop_id = ?${bc.sql}
              AND (c.phone = ? OR c.phone LIKE ? OR REPLACE(c.phone,' ','') LIKE ?)
            ORDER BY c.last_purchase_at DESC
            LIMIT 8
        `, [req.shopId, ...bc.args, phone, `%${tail}%`, `%${tail}%`]);

        res.json({ success: true, customers: rows });
    } catch (err) {
        console.error('Customer lookup error:', err);
        res.status(500).json({ success: false, message: 'Lookup failed' });
    }
});

// ============================================================
// CRM — create customer inline (from POS)
// POST /bills/api/customers
// ============================================================
router.post('/api/customers', requirePermissionOrAdmin('bills.create'), getShopDetails, async (req, res) => {
    try {
        const { name, phone, email, address } = req.body;
        if (!phone || !phone.trim()) {
            return res.status(400).json({ success: false, message: 'Phone is required' });
        }

        const cleanPhone = phone.trim();
        const bc = branchScope(req, 'c');

        // Duplicate check (same shop, same phone, same branch scope)
        const [existing] = await pool.execute(`
            SELECT c.id, c.name FROM customers c
            WHERE c.shop_id = ?${bc.sql} AND c.phone = ?
            LIMIT 1
        `, [req.shopId, ...bc.args, cleanPhone]);

        if (existing.length > 0) {
            return res.json({
                success: true,
                customer: existing[0],
                existed: true,
                message: 'Customer already exists'
            });
        }

        const id = generateUUID();
        const branchId = isSuperAdmin(req) ? null : (req.branchId || null);

        await pool.execute(`
            INSERT INTO customers
            (id, shop_id, branch_id, name, phone, email, address,
             type, is_pos_customer, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'regular', 1, NOW(), NOW())
        `, [
            id, req.shopId, branchId,
            (name || '').trim() || 'Walk-in Customer',
            cleanPhone,
            email || null,
            address || null
        ]);

        res.json({
            success: true,
            customer: { id, name: (name || '').trim() || 'Walk-in Customer', phone: cleanPhone },
            existed: false,
            message: 'Customer created'
        });
    } catch (err) {
        console.error('Customer create error:', err);
        res.status(500).json({ success: false, message: 'Failed to create customer' });
    }
});

// ============================================================
// CRM — customer purchase history (for POS side panel)
// GET /bills/api/customers/:id/history
// ============================================================
router.get('/api/customers/:id/history', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        const customerId = req.params.id;
        const b = branchScope(req, 'b');

        const [bills] = await pool.execute(`
            SELECT b.id, b.bill_number, b.total_amount, b.paid_amount,
                   b.due_amount, b.payment_method, b.created_at
            FROM bills b
            WHERE b.shop_id = ? AND b.customer_id = ?${b.sql}
            ORDER BY b.created_at DESC
            LIMIT 10
        `, [req.shopId, customerId, ...b.args]);

        const [totals] = await pool.execute(`
            SELECT COUNT(*) as bill_count,
                   COALESCE(SUM(b.total_amount),0) as total_spent,
                   COALESCE(SUM(b.due_amount),0) as total_due
            FROM bills b
            WHERE b.shop_id = ? AND b.customer_id = ?${b.sql}
        `, [req.shopId, customerId, ...b.args]);

        res.json({
            success: true,
            bills: bills || [],
            totals: totals[0] || { bill_count: 0, total_spent: 0, total_due: 0 }
        });
    } catch (err) {
        console.error('Customer history error:', err);
        res.status(500).json({ success: false, message: 'Failed to load history' });
    }
});

// ============================================================
// GET /bills/lookup/:billNumber — find bill by number for return
// ============================================================
router.get('/lookup/:billNumber', requirePermissionOrAdmin('bills.view'), getShopDetails, requireRetailBusiness, async (req, res) => {
    try {
        const billNumber = req.params.billNumber;
        const b = branchScope(req, 'b');

        const [billRows] = await pool.execute(`
            SELECT b.id, b.bill_number, b.customer_name, b.customer_phone,
                   b.subtotal, b.discount, b.tax, b.total_amount,
                   b.paid_amount, b.due_amount, b.payment_method, b.created_at
            FROM bills b
            WHERE b.shop_id = ? AND b.bill_number = ?${b.sql}
            LIMIT 1
        `, [req.shopId, billNumber, ...b.args]);

        if (billRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Bill not found' });
        }

        const [items] = await pool.execute(`
            SELECT bi.id, bi.product_id, bi.quantity, bi.unit_price, bi.total_price,
                   p.name as product_name, p.sku
            FROM bill_items bi
            LEFT JOIN products p ON bi.product_id = p.id
            WHERE bi.bill_id = ? AND bi.shop_id = ?
        `, [billRows[0].id, req.shopId]);

        res.json({
            success: true,
            bill: { ...billRows[0], items }
        });
    } catch (err) {
        console.error('Bill lookup error:', err);
        res.status(500).json({ success: false, message: 'Failed to load bill' });
    }
});

module.exports = router;