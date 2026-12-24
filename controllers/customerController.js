const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const crypto = require('crypto');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

// ============================================================
// HELPERS
// ============================================================
const generateUUID = () => crypto.randomUUID();

const isSuperAdmin = (req) => req.session.roleName === 'Super Admin';

const branchScope = (req, alias = 'c') => {
    if (isSuperAdmin(req) || !req.branchId) {
        return { sql: '', args: [] };
    }
    return {
        sql: ` AND (${alias}.branch_id = ? OR ${alias}.branch_id IS NULL)`,
        args: [req.branchId]
    };
};

// ============================================================
// MIDDLEWARE — shop + branch (uses plain string IDs — matches char(36) schema)
// ============================================================
const getShopDetails = async (req, res, next) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    try {
        // Fetch user's shop + home_branch_id + role
        const [users] = await pool.execute(
            `SELECT u.shop_id, u.home_branch_id, r.role_name
             FROM users u LEFT JOIN roles r ON r.id = u.role_id
             WHERE u.id = ?`,
            [req.session.userId]
        );

        if (users.length === 0 || !users[0].shop_id) {
            return res.status(403).json({ success: false, message: 'Shop not found' });
        }

        req.shopId = req.session.shopId || users[0].shop_id;
        req.session.shopId = req.shopId;

        const userHomeBranchId = users[0].home_branch_id || null;
        const roleName = users[0].role_name || req.session.roleName || '';
        if (!req.session.roleName && roleName) req.session.roleName = roleName;

        // Super Admin => null (all branches). Everyone else => home branch.
        req.branchId = (roleName === 'Super Admin') ? null : userHomeBranchId;

        const [shops] = await pool.execute('SELECT * FROM shops WHERE id = ?', [req.shopId]);

        if (shops.length === 0) {
            return res.status(404).json({ success: false, message: 'Shop not found' });
        }

        req.shop = {
            id: req.shopId,
            name: shops[0].name || 'My Shop',
            logo: shops[0].logo ? `/uploads/shop_logos/${shops[0].logo}` : null,
            currency: shops[0].currency || 'PKR',
            primary_color: shops[0].primary_color || '#4e73df',
            secondary_color: shops[0].secondary_color || '#858796'
        };

        next();
    } catch (err) {
        console.error('Error in getShopDetails middleware:', err);
        res.status(500).json({
            success: false,
            message: 'Server error',
            details: err.message
        });
    }
};

// ============================================================
// DEBUG / TEST ROUTES (must come before /:id)
// ============================================================
router.get('/test', requirePermissionOrAdmin('customers.view'), getShopDetails, (req, res) => {
    res.json({ success: true, message: 'Customers API is working', shop: req.shop });
});

router.get('/debug/check', requirePermissionOrAdmin('customers.view'), getShopDetails, async (req, res) => {
    let connection;
    try {
        connection = await pool.getConnection();

        const [testResult] = await connection.execute('SELECT 1 as test');

        const [shopCheck] = await connection.execute(
            'SELECT id FROM shops WHERE id = ?',
            [req.shopId]
        );

        const [columns] = await connection.execute('DESCRIBE customers');

        connection.release();

        res.json({
            success: true,
            message: 'Database is working correctly',
            shop: {
                id: req.shopId,
                exists: shopCheck.length > 0,
                name: req.shop.name
            },
            test: testResult,
            columns: columns.map(c => c.Field)
        });
    } catch (err) {
        console.error('Debug error:', err);
        if (connection) connection.release();
        res.status(500).json({
            success: false,
            message: 'Debug check failed',
            error: err.message,
            sqlMessage: err.sqlMessage
        });
    }
});

// ============================================================
// SEARCH — must come BEFORE /:id
// ============================================================
router.get('/search/:query', requirePermissionOrAdmin('customers.view'), getShopDetails, async (req, res) => {
    try {
        const searchQuery = `%${req.params.query}%`;

        const [customers] = await pool.execute(`
            SELECT id, name, phone, email, address
            FROM customers
            WHERE shop_id = ?
              AND (name LIKE ? OR phone LIKE ? OR email LIKE ?)
            ORDER BY name
            LIMIT 20
        `, [req.shopId, searchQuery, searchQuery, searchQuery]);

        res.json({ success: true, customers });
    } catch (err) {
        console.error('Error searching customers:', err);
        res.status(500).json({ success: false, message: 'Failed to search customers' });
    }
});

// ============================================================
// GET /customers — main page
// ============================================================
router.get('/', requirePermissionOrAdmin('customers.view'), getShopDetails, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const search = req.query.search || '';
        const offset = (page - 1) * limit;

        // --- Count ---
        let countQuery = 'SELECT COUNT(*) as total FROM customers WHERE shop_id = ?';
        const countParams = [req.shopId];
        if (search) {
            countQuery += ' AND (name LIKE ? OR phone LIKE ? OR email LIKE ?)';
            const term = `%${search}%`;
            countParams.push(term, term, term);
        }
        const [countResult] = await pool.execute(countQuery, countParams);
        const totalCustomers = countResult[0].total;
        const totalPages = Math.ceil(totalCustomers / limit);

        // --- Paginated customers ---
        let customersQuery = `
            SELECT id, name, phone, email, address, type, city, country,
                   notes, discount, credit_limit, created_at, updated_at
            FROM customers
            WHERE shop_id = ?
        `;
        const customersParams = [req.shopId];
        if (search) {
            customersQuery += ' AND (name LIKE ? OR phone LIKE ? OR email LIKE ?)';
            const term = `%${search}%`;
            customersParams.push(term, term, term);
        }
        customersQuery += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
        customersParams.push(limit, offset);

        const [customers] = await pool.execute(customersQuery, customersParams);

        // --- Stats ---
        const [statsResult] = await pool.execute(`
            SELECT
                COUNT(*) as total_customers,
                COUNT(DISTINCT phone) as unique_phones,
                COUNT(DISTINCT email) as unique_emails,
                DATE(MAX(created_at)) as last_added,
                DATE(MIN(created_at)) as first_added
            FROM customers
            WHERE shop_id = ?
        `, [req.shopId]);

        const stats = statsResult[0] || {
            total_customers: 0, unique_phones: 0, unique_emails: 0,
            last_added: null, first_added: null
        };

        // --- Top customers ---
        const [topCustomers] = await pool.execute(`
            SELECT
                c.id, c.name, c.phone,
                COUNT(b.id) as purchase_count,
                COALESCE(SUM(b.total_amount), 0) as total_spent,
                MAX(b.created_at) as last_purchase
            FROM customers c
            LEFT JOIN bills b ON b.customer_id = c.id AND b.shop_id = c.shop_id
            WHERE c.shop_id = ?
            GROUP BY c.id, c.name, c.phone
            ORDER BY total_spent DESC
            LIMIT 10
        `, [req.shopId]);

        res.render('customers/index', {
            title: 'Customer Management',
            shop: req.shop,
            customers,
            stats,
            topCustomers,
            pagination: {
                currentPage: page,
                totalPages,
                limit,
                totalCustomers
            },
            search
        });
    } catch (err) {
        console.error('Error loading customers:', err);
        res.status(500).render('error', {
            message: 'Failed to load customers',
            shop: req.shop,
            error: process.env.NODE_ENV === 'development' ? err.message : undefined
        });
    }
});

// ============================================================
// POST /customers — add new customer
// ============================================================
router.post('/', requirePermissionOrAdmin('customers.create'), getShopDetails, async (req, res) => {
    let connection;
    try {
        const {
            name, phone, email, address, type,
            city, country, notes, reference, discount, credit_limit
        } = req.body;

        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, message: 'Name is required' });
        }

        connection = await pool.getConnection();

        // Verify shop exists
        const [shopCheck] = await connection.execute(
            'SELECT id FROM shops WHERE id = ?',
            [req.shopId]
        );
        if (shopCheck.length === 0) {
            connection.release();
            return res.status(400).json({ success: false, message: 'Shop not found' });
        }

        const customerId = generateUUID();
        const nameValue = name.trim();

        // Phone — optional, 11 digits starting with 0 if provided
        let phoneValue = null;
        if (phone && phone.trim()) {
            phoneValue = phone.replace(/\D/g, '');
            if (phoneValue.length > 0 && !/^0\d{10}$/.test(phoneValue)) {
                connection.release();
                return res.status(400).json({
                    success: false,
                    message: 'Phone number must be 11 digits starting with 0'
                });
            }
        }

        // Duplicate phone check
        if (phoneValue) {
            const [dup] = await connection.execute(
                'SELECT id FROM customers WHERE shop_id = ? AND phone = ?',
                [req.shopId, phoneValue]
            );
            if (dup.length > 0) {
                connection.release();
                return res.status(400).json({
                    success: false,
                    message: 'Customer with this phone number already exists'
                });
            }
        }

        const emailValue = email && email.trim() ? email.trim() : null;
        const addressValue = address && address.trim() ? address.trim() : null;
        const typeValue = type || 'regular';
        const cityValue = city && city.trim() ? city.trim() : null;
        const countryValue = country && country.trim() ? country.trim() : 'Pakistan';
        const notesValue = notes && notes.trim() ? notes.trim() : null;
        const referenceValue = reference && reference.trim() ? reference.trim() : null;
        const discountValue = discount ? parseFloat(discount) || 0 : 0;
        const creditLimitValue = credit_limit ? parseFloat(credit_limit) || 0 : 0;

        await connection.execute(`
            INSERT INTO customers (
                id, shop_id, branch_id, name, phone, email, address,
                type, city, country, notes, reference, discount, credit_limit
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            customerId, req.shopId, req.branchId || null,
            nameValue, phoneValue, emailValue, addressValue,
            typeValue, cityValue, countryValue, notesValue,
            referenceValue, discountValue, creditLimitValue
        ]);

        connection.release();

        res.json({
            success: true,
            message: 'Customer added successfully',
            customerId
        });
    } catch (err) {
        console.error('Error adding customer:', err);
        if (connection) connection.release();

        let message = 'Failed to add customer';
        if (err.code === 'ER_DUP_ENTRY') {
            if (err.sqlMessage && err.sqlMessage.includes('phone')) {
                message = 'Customer with this phone number already exists';
            } else if (err.sqlMessage && err.sqlMessage.includes('email')) {
                message = 'Customer with this email already exists';
            } else {
                message = 'Customer with this information already exists';
            }
        } else if (err.code === 'ER_NO_REFERENCED_ROW_2') {
            message = 'Shop not found';
        }

        res.status(500).json({ success: false, message });
    }
});

// ============================================================
// GET /customers/:id — details + ledger + stats + favorites
// ============================================================
router.get('/:id', requirePermissionOrAdmin('customers.view'), getShopDetails, async (req, res) => {
    try {
        const customerId = req.params.id;

        const [customers] = await pool.execute(`
            SELECT id, name, phone, email, address, type, city, country,
                   notes, discount, credit_limit, created_at, updated_at
            FROM customers
            WHERE id = ? AND shop_id = ?
        `, [customerId, req.shopId]);

        if (customers.length === 0) {
            return res.status(404).json({ success: false, message: 'Customer not found' });
        }

        const customer = customers[0];

        // Bills for this customer
        const [ledger] = await pool.execute(`
            SELECT
                b.id as bill_id,
                b.bill_number,
                b.total_amount,
                b.paid_amount,
                b.due_amount,
                b.payment_method,
                b.created_at,
                b.notes as bill_notes
            FROM bills b
            WHERE b.shop_id = ? AND b.customer_id = ?
            ORDER BY b.created_at DESC
        `, [req.shopId, customerId]);

        // Flat items — group in JS
        const [ledgerItems] = await pool.execute(`
            SELECT
                bi.bill_id,
                p.name as product_name,
                bi.quantity,
                bi.unit_price,
                bi.total_price
            FROM bill_items bi
            LEFT JOIN products p ON bi.product_id = p.id
            JOIN bills b ON bi.bill_id = b.id
            WHERE b.shop_id = ? AND b.customer_id = ?
        `, [req.shopId, customerId]);

        const itemsByBill = {};
        for (const item of ledgerItems) {
            (itemsByBill[item.bill_id] = itemsByBill[item.bill_id] || []).push({
                product_name: item.product_name,
                quantity: item.quantity,
                unit_price: item.unit_price,
                total_price: item.total_price
            });
        }

        // Purchase stats
        const [statsResult] = await pool.execute(`
            SELECT
                COUNT(*) as total_purchases,
                COALESCE(SUM(total_amount), 0) as total_spent,
                COALESCE(AVG(total_amount), 0) as avg_purchase,
                COALESCE(MIN(total_amount), 0) as min_purchase,
                COALESCE(MAX(total_amount), 0) as max_purchase,
                COALESCE(SUM(due_amount), 0) as total_due,
                DATE(MIN(created_at)) as first_purchase,
                DATE(MAX(created_at)) as last_purchase
            FROM bills
            WHERE shop_id = ? AND customer_id = ?
        `, [req.shopId, customerId]);

        const purchaseStats = statsResult[0] || {
            total_purchases: 0, total_spent: 0, avg_purchase: 0,
            min_purchase: 0, max_purchase: 0, total_due: 0,
            first_purchase: null, last_purchase: null
        };

        // Favorite products
        const [favoriteProducts] = await pool.execute(`
            SELECT
                p.name,
                COUNT(bi.id) as purchase_count,
                SUM(bi.quantity) as total_quantity,
                COALESCE(SUM(bi.total_price), 0) as total_spent
            FROM bill_items bi
            JOIN products p ON bi.product_id = p.id
            JOIN bills b ON bi.bill_id = b.id
            WHERE b.shop_id = ? AND b.customer_id = ?
            GROUP BY p.id, p.name
            ORDER BY total_spent DESC
            LIMIT 10
        `, [req.shopId, customerId]);

        const formattedLedger = ledger.map(bill => ({
            ...bill,
            items: itemsByBill[bill.bill_id] || []
        }));

        res.json({
            success: true,
            customer,
            ledger: formattedLedger,
            purchaseStats,
            favoriteProducts
        });
    } catch (err) {
        console.error('Error loading customer details:', err);
        res.status(500).json({ success: false, message: 'Failed to load customer details' });
    }
});

// ============================================================
// PUT /customers/:id — update
// ============================================================
router.put('/:id', requirePermissionOrAdmin('customers.edit'), getShopDetails, async (req, res) => {
    let connection;
    try {
        const customerId = req.params.id;
        const {
            name, phone, email, address, type,
            city, country, notes, discount, credit_limit
        } = req.body;

        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, message: 'Name is required' });
        }

        connection = await pool.getConnection();

        // Verify customer exists
        const [existing] = await connection.execute(
            'SELECT id FROM customers WHERE id = ? AND shop_id = ?',
            [customerId, req.shopId]
        );
        if (existing.length === 0) {
            connection.release();
            return res.status(404).json({ success: false, message: 'Customer not found' });
        }

        // Phone validation
        let cleanPhone = null;
        if (phone && phone.trim()) {
            cleanPhone = phone.replace(/\D/g, '');
            if (cleanPhone.length > 0 && !/^0\d{10}$/.test(cleanPhone)) {
                connection.release();
                return res.status(400).json({
                    success: false,
                    message: 'Phone number must be 11 digits starting with 0'
                });
            }

            // Duplicate check (excluding self)
            const [dup] = await connection.execute(
                'SELECT id FROM customers WHERE shop_id = ? AND phone = ? AND id != ?',
                [req.shopId, cleanPhone, customerId]
            );
            if (dup.length > 0) {
                connection.release();
                return res.status(400).json({
                    success: false,
                    message: 'Phone number already exists for another customer'
                });
            }
        }

        await connection.execute(`
            UPDATE customers
            SET name = ?, phone = ?, email = ?, address = ?,
                type = ?, city = ?, country = ?, notes = ?,
                discount = ?, credit_limit = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND shop_id = ?
        `, [
            name.trim(),
            cleanPhone,
            email && email.trim() ? email.trim() : null,
            address && address.trim() ? address.trim() : null,
            type || 'regular',
            city && city.trim() ? city.trim() : null,
            country && country.trim() ? country.trim() : 'Pakistan',
            notes && notes.trim() ? notes.trim() : null,
            discount ? parseFloat(discount) || 0 : 0,
            credit_limit ? parseFloat(credit_limit) || 0 : 0,
            customerId,
            req.shopId
        ]);

        connection.release();

        res.json({ success: true, message: 'Customer updated successfully' });
    } catch (err) {
        console.error('Error updating customer:', err);
        if (connection) connection.release();
        res.status(500).json({ success: false, message: 'Failed to update customer' });
    }
});

// ============================================================
// DELETE /customers/:id
// ============================================================
router.delete('/:id', requirePermissionOrAdmin('customers.delete'), getShopDetails, async (req, res) => {
    let connection;
    try {
        const customerId = req.params.id;

        connection = await pool.getConnection();

        // Block delete if customer has bills
        const [billCount] = await connection.execute(
            'SELECT COUNT(*) as count FROM bills WHERE customer_id = ? AND shop_id = ?',
            [customerId, req.shopId]
        );

        if (billCount[0].count > 0) {
            connection.release();
            return res.status(400).json({
                success: false,
                message: 'Cannot delete customer with purchase history'
            });
        }

        const [result] = await connection.execute(
            'DELETE FROM customers WHERE id = ? AND shop_id = ?',
            [customerId, req.shopId]
        );

        connection.release();

        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: 'Customer not found' });
        }

        res.json({ success: true, message: 'Customer deleted successfully' });
    } catch (err) {
        console.error('Error deleting customer:', err);
        if (connection) connection.release();
        res.status(500).json({ success: false, message: 'Failed to delete customer' });
    }
});

module.exports = router;