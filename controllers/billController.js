const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const crypto = require('crypto');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

// Helper: Generate normal UUID String
const generateUUID = () => crypto.randomUUID();

// Middleware to get shop details (FIXED)
const getShopDetails = async (req, res, next) => {
    if (!req.session.shopId) {
        return res.status(403).json({ success: false, message: 'Shop not identified' });
    }

    try {
        // FIXED: Removed UUID_TO_BIN
        const [shops] = await pool.execute(
            'SELECT * FROM shops WHERE id = ?',
            [req.session.shopId]
        );

        if (shops.length === 0) {
            return res.status(404).json({ success: false, message: 'Shop not found' });
        }

        req.shop = {
            id: req.session.shopId,
            name: shops[0].name || 'My Shop',
            logo: shops[0].logo ? `/uploads/shop_logos/${shops[0].logo}` : null,
            currency: shops[0].currency || 'PKR',
            primary_color: shops[0].primary_color || '#007bff',
            secondary_color: shops[0].secondary_color || '#6c757d'
        };

        next();
    } catch (err) {
        console.error('Error fetching shop details:', err);
        return res.status(500).json({
            success: false,
            message: 'Internal server error',
            details: err.message
        });
    }
};

// GET /bills - Render bills page with products
router.get('/', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = 10;
        const offset = (page - 1) * limit;

        // FIXED: Removed BIN_TO_UUID
        const [bills] = await pool.execute(`
            SELECT b.*, COUNT(bi.id) as item_count
            FROM bills b
            LEFT JOIN bill_items bi ON b.id = bi.bill_id
            WHERE b.shop_id = ?
            GROUP BY b.id
            ORDER BY b.created_at DESC
            LIMIT ? OFFSET ?
        `, [req.shop.id, limit, offset]);

        const [[{ total }]] = await pool.execute(`
            SELECT COUNT(*) as total FROM bills 
            WHERE shop_id = ?
        `, [req.shop.id]);

        const totalPages = Math.ceil(total / limit);

        // FIXED: Removed BIN_TO_UUID
        const [products] = await pool.execute(`
            SELECT 
                p.id,
                p.name,
                p.sku,
                COALESCE(i.selling_price, 0) as selling_price,
                COALESCE(i.current_quantity, 0) as quantity,
                p.brand,
                p.status
            FROM products p
            LEFT JOIN inventory i ON p.id = i.product_id
            WHERE p.shop_id = ?
            AND COALESCE(i.current_quantity, 0) > 0
            AND p.status = 'active'
            ORDER BY p.name
        `, [req.shop.id]);

        res.render('bills/index', {
            title: 'Sales & Returns',
            recentBills: bills,
            products: products,
            currentPage: page,
            totalPages,
            shop: req.shop
        });
    } catch (err) {
        console.error('Error fetching bills:', err);
        res.status(500).render('error', {
            message: 'Failed to load bills',
            shop: req.shop
        });
    }
});

// POST /bills - Create new bill
router.post('/', requirePermissionOrAdmin('bills.create'), getShopDetails, async (req, res) => {
    console.log('Received bill creation request:', { body: req.body, shopId: req.shop.id });
    const userId = req.session.userId;
    const { customer_name, customer_phone, payment_method, paid_amount, notes, items, tax_amount } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'No items in transaction' });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();

        // FIXED: Removed UUID_TO_BIN from placeholders
        const productIds = items.map(item => item.productId).filter(id => id && id.length === 36);
        if (productIds.length === 0) throw new Error('No valid product IDs found.');

        const placeholders = productIds.map(() => '?').join(',');
        
        // FIXED: Removed BIN_TO_UUID
        const [products] = await connection.execute(`
            SELECT p.id, p.name, COALESCE(i.current_quantity, 0) as quantity, COALESCE(i.selling_price, 0) as selling_price
            FROM products p
            LEFT JOIN inventory i ON p.id = i.product_id
            WHERE p.id IN (${placeholders})
            AND p.shop_id = ?
            AND p.status = 'active'
        `, [...productIds, req.shop.id]);

        if (products.length === 0) throw new Error('No valid products found.');

        const productMap = new Map();
        products.forEach(p => productMap.set(p.id, p));

        const saleItems = items.filter(item => item.type === 'sale');
        for (const item of saleItems) {
            const product = productMap.get(item.productId);
            if (!product) throw new Error(`Product not found: ${item.name}`);
            if (product.quantity < item.quantity) throw new Error(`Insufficient stock for ${item.name}. Available: ${product.quantity}`);
        }

        // Calculate totals
        const salesSubtotal = saleItems.reduce((sum, item) => {
            const product = productMap.get(item.productId);
            return sum + ((product ? product.selling_price : item.price) * item.quantity);
        }, 0);

        const returnItems = items.filter(item => item.type === 'return');
        const returnsSubtotal = returnItems.reduce((sum, item) => {
            const product = productMap.get(item.productId);
            return sum + ((product ? product.selling_price : item.price) * item.quantity);
        }, 0);

        const totalDiscount = items.reduce((sum, item) => sum + (item.discount || 0), 0);
        const tax = tax_amount ? parseFloat(tax_amount) : 1.00;
        const total = salesSubtotal - returnsSubtotal - totalDiscount + tax;
        const due = total - (parseFloat(paid_amount) || 0);

        const billNumber = 'INV-' + new Date().getFullYear() + '-' + Math.floor(1000 + Math.random() * 9000);
        const billId = generateUUID();

        // FIXED: Removed UUID_TO_BIN
        await connection.execute(`
            INSERT INTO bills
            (id, shop_id, bill_number, customer_name, customer_phone, subtotal, tax, total_amount, paid_amount, due_amount, payment_method, notes, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
        `, [
            billId, req.shop.id, billNumber, customer_name || 'Walk-in Customer',
            customer_phone || '', salesSubtotal - returnsSubtotal, tax, total,
            paid_amount || 0, due, payment_method || 'cash', notes || '', userId || null
        ]);

        for (const item of items) {
            const product = productMap.get(item.productId);
            const unitPrice = product ? product.selling_price : item.price;
            const itemTotal = (unitPrice * item.quantity) - (item.discount || 0);
            const billItemId = generateUUID();

            // FIXED: Removed UUID_TO_BIN
            await connection.execute(`
                INSERT INTO bill_items
                (id, shop_id, bill_id, product_id, quantity, unit_price, total_price, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
            `, [billItemId, req.shop.id, billId, item.productId, item.quantity, unitPrice, itemTotal]);

            if (item.type === 'sale') {
                await connection.execute(`
                    UPDATE inventory SET current_quantity = current_quantity - ?, updated_at = NOW()
                    WHERE product_id = ? AND shop_id = ?
                `, [item.quantity, item.productId, req.shop.id]);
            } else if (item.type === 'return') {
                await connection.execute(`
                    UPDATE inventory SET current_quantity = current_quantity + ?, updated_at = NOW()
                    WHERE product_id = ? AND shop_id = ?
                `, [item.quantity, item.productId, req.shop.id]);
            }
        }

        await connection.commit();

        res.json({
            success: true,
            billId: billId,
            billNumber: billNumber,
            total: total,
            currency: req.shop.currency,
            billDetails: {
                bill_number: billNumber,
                customer_name: customer_name || 'Walk-in Customer',
                customer_phone: customer_phone || '',
                subtotal: salesSubtotal - returnsSubtotal,
                tax: tax,
                total_amount: total,
                paid_amount: paid_amount || 0,
                due_amount: due,
                payment_method: payment_method || 'cash',
                notes: notes || '',
                created_at: new Date()
            },
            billItems: items.map(item => {
                const product = productMap.get(item.productId);
                return {
                    product_name: item.name,
                    quantity: item.quantity,
                    unit_price: product ? product.selling_price : item.price,
                    discount: item.discount || 0,
                    total_price: (product ? product.selling_price * item.quantity : item.price * item.quantity) - (item.discount || 0),
                    item_type: item.type
                };
            }),
            message: 'Transaction completed successfully'
        });
    } catch (err) {
        if (connection) await connection.rollback();
        console.error('Error creating bill:', err);
        res.status(500).json({ success: false, message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// GET /bills/search - Search bills
router.get('/search', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        const { query, type } = req.query;
        if (!query) return res.json({ success: true, bills: [] });

        let searchQuery = '';
        let params = [req.shop.id];

        if (type === 'customer') {
            // FIXED: Removed BIN_TO_UUID and UUID_TO_BIN
            searchQuery = `
                SELECT b.*, COUNT(bi.id) as item_count
                FROM bills b LEFT JOIN bill_items bi ON b.id = bi.bill_id
                WHERE b.shop_id = ? AND (b.customer_name LIKE ? OR b.customer_phone LIKE ?)
                GROUP BY b.id ORDER BY b.created_at DESC LIMIT 10
            `;
            params.push(`%${query}%`, `%${query}%`);
        } else if (type === 'bill') {
            searchQuery = `
                SELECT b.*, COUNT(bi.id) as item_count
                FROM bills b LEFT JOIN bill_items bi ON b.id = bi.bill_id
                WHERE b.shop_id = ? AND b.bill_number LIKE ?
                GROUP BY b.id ORDER BY b.created_at DESC LIMIT 10
            `;
            params.push(`%${query}%`);
        }

        const [bills] = await pool.execute(searchQuery, params);
        res.json({ success: true, bills });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to search bills' });
    }
});

// GET /bills/:id/items - Get bill items
router.get('/:id/items', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        const billId = req.params.id;

        // FIXED: Removed UUID_TO_BIN and BIN_TO_UUID
        const [items] = await pool.execute(`
            SELECT bi.*, p.sku, COALESCE(i.current_quantity, 0) as current_stock, p.brand
            FROM bill_items bi
            LEFT JOIN products p ON bi.product_id = p.id
            LEFT JOIN inventory i ON p.id = i.product_id
            WHERE bi.bill_id = ? AND bi.shop_id = ?
        `, [billId, req.shop.id]);

        const [[bill]] = await pool.execute(`
            SELECT id, bill_number, customer_name, customer_phone, subtotal, tax, total_amount, paid_amount, due_amount, payment_method, notes, created_at
            FROM bills WHERE id = ? AND shop_id = ?
        `, [billId, req.shop.id]);

        res.json({ success: true, bill: { ...bill, items: items } });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to load bill items' });
    }
});

// GET /bills/:id - Get bill details
router.get('/:id', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        const billId = req.params.id;

        // FIXED: Removed UUID_TO_BIN and BIN_TO_UUID
        const [[bill]] = await pool.execute(`
            SELECT id, bill_number, customer_name, customer_phone, subtotal, tax, total_amount, paid_amount, due_amount, payment_method, notes, created_at
            FROM bills WHERE id = ? AND shop_id = ?
        `, [billId, req.shop.id]);

        const [items] = await pool.execute(`
            SELECT product_id, quantity, unit_price, total_price
            FROM bill_items WHERE bill_id = ? AND shop_id = ?
        `, [billId, req.shop.id]);

        res.json({ 
            success: true, bill, items, 
            shop: { currency: req.shop.currency, logo: req.shop.logo, name: req.shop.name } 
        });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to load bill details' });
    }
});

// GET /bills/api/products
router.get('/api/products', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        const { search } = req.query;
        // FIXED: Removed BIN_TO_UUID and UUID_TO_BIN
        let query = `
            SELECT p.id, p.name, p.sku, COALESCE(i.selling_price, 0) as price, COALESCE(i.current_quantity, 0) as stock, p.brand
            FROM products p LEFT JOIN inventory i ON p.id = i.product_id
            WHERE p.shop_id = ? AND p.status = 'active'
        `;
        let params = [req.shop.id];

        if (search && search.length > 0) {
            query += ' AND (p.name LIKE ? OR p.sku LIKE ? OR p.brand LIKE ?)';
            params.push(`%${search}%`, `%${search}%`, `%${search}%`);
        }

        query += ' ORDER BY p.name LIMIT 20';
        const [products] = await pool.execute(query, params);
        res.json({ success: true, products });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to fetch products' });
    }
});

// GET /bills/api/customer-bills
router.get('/api/customer-bills', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        const { phone, name, search } = req.query;
        if (!phone && !name && !search) return res.json({ success: true, bills: [] });

        // FIXED: Removed BIN_TO_UUID and UUID_TO_BIN
        let query = `
            SELECT b.*, COUNT(bi.id) as item_count
            FROM bills b LEFT JOIN bill_items bi ON b.id = bi.bill_id
            WHERE b.shop_id = ?
        `;
        let params = [req.shop.id];

        if (phone) { query += ' AND b.customer_phone LIKE ?'; params.push(`%${phone}%`); }
        if (name) { query += ' AND b.customer_name LIKE ?'; params.push(`%${name}%`); }
        if (search) { 
            query += ' AND (b.customer_name LIKE ? OR b.customer_phone LIKE ? OR b.bill_number LIKE ?)'; 
            params.push(`%${search}%`, `%${search}%`, `%${search}%`); 
        }

        query += ' GROUP BY b.id ORDER BY b.created_at DESC LIMIT 10';
        const [bills] = await pool.execute(query, params);
        res.json({ success: true, bills });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to fetch customer bills' });
    }
});

// GET /bills/api/debug-stock
router.get('/api/debug-stock', requirePermissionOrAdmin('bills.view'), getShopDetails, async (req, res) => {
    try {
        // FIXED: Removed BIN_TO_UUID and UUID_TO_BIN
        const [products] = await pool.execute(`
            SELECT p.id, p.name, p.sku, COALESCE(i.current_quantity, 0) as stock, COALESCE(i.selling_price, 0) as selling_price
            FROM products p LEFT JOIN inventory i ON p.id = i.product_id
            WHERE p.shop_id = ? AND p.status = 'active' ORDER BY p.name
        `, [req.shop.id]);
        res.json({ success: true, products, shopId: req.shop.id });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to fetch stock info' });
    }
});

module.exports = router;