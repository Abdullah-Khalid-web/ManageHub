const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');
const productInputError = (message) => Object.assign(new Error(message), { status: 400 });

// ============================================================
// BRANCH HELPERS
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

const parseIngredients = (value) => {
    if (value === undefined || value === null || value === '') return [];
    let rows = value;
    if (typeof value === 'string') {
        try {
            rows = JSON.parse(value);
        } catch {
            throw productInputError('Ingredients must be valid JSON.');
        }
    }
    if (!Array.isArray(rows) || rows.length > 100) {
        throw productInputError('A recipe can contain up to 100 ingredients.');
    }

    const seen = new Set();
    return rows.map((row) => {
        const rawMaterialId = String(row?.raw_material_id || '');
        const quantity = Number(row?.quantity ?? row?.quantity_required);
        const unit = String(row?.unit || '').trim();
        if (!rawMaterialId || rawMaterialId.length > 36 || !Number.isFinite(quantity) || quantity <= 0 || !unit || unit.length > 50) {
            throw productInputError('Each ingredient needs a valid material, positive quantity, and unit.');
        }
        if (seen.has(rawMaterialId)) throw productInputError('Each raw material can only be added once to a recipe.');
        seen.add(rawMaterialId);
        return { rawMaterialId, quantity, unit };
    });
};

const saveIngredients = async (connection, req, productId, branchId, ingredients) => {
    if (!ingredients.length) return;
    const ids = ingredients.map((ingredient) => ingredient.rawMaterialId);
    const placeholders = ids.map(() => '?').join(', ');
    const rawBranch = branchScope(req, 'rm');
    const [materials] = await connection.execute(
        `SELECT rm.id, rm.unit_of_measure FROM raw_materials rm
         WHERE rm.shop_id = ? AND rm.is_active = 1 AND rm.id IN (${placeholders})${rawBranch.sql}`,
        [req.shopId, ...ids, ...rawBranch.args]
    );
    const materialsById = new Map(materials.map((material) => [material.id, material]));
    for (const ingredient of ingredients) {
        const material = materialsById.get(ingredient.rawMaterialId);
        if (!material) throw productInputError('A recipe ingredient is not available in this shop or branch.');
        if (ingredient.unit.toLowerCase() !== String(material.unit_of_measure || '').trim().toLowerCase()) {
            throw productInputError(`Recipe unit must match the ingredient stock unit (${material.unit_of_measure}).`);
        }
        await connection.execute(
            `INSERT INTO ingredients
             (id, shop_id, branch_id, main_product_id, raw_material_id, quantity_required, unit)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [require('crypto').randomUUID(), req.shopId, branchId, productId, ingredient.rawMaterialId, ingredient.quantity, ingredient.unit]
        );
    }
};

const denyRestaurantFinishedStock = (req, res, next) => {
    if (req.businessTypeSlug === 'restaurant') {
        return res.status(403).json({
            success: false,
            message: 'Restaurant menu products use recipe ingredients instead of finished-product stock. Receive ingredients from Raw Materials.'
        });
    }
    next();
};

// Configure multer for product images
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadDir = path.join(__dirname, '../uploads');
        if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'product-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/')) cb(null, true);
        else cb(new Error('Only image files are allowed!'), false);
    }
});

// ============================================================
// MIDDLEWARE — shop + branch
// ============================================================
const getShopInfo = async (req, res, next) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    try {
        req.shopId = req.session.shopId;

        // Fetch home_branch_id + role in one query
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

        // Super Admin => null (all branches). Everyone else => home branch.
        req.branchId = (roleName === 'Super Admin') ? null : userHomeBranchId;

        if (req.session.branchId !== userHomeBranchId) {
            req.session.branchId = userHomeBranchId;
        }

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
                business_type_slug: shops[0].business_type_slug || null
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
        res.status(500).json({ success: false, message: 'Server error', details: err.message });
    }
};

// ============================================================
// GET products listing
// ============================================================
// GET products listing — render shell; DataTables loads rows
router.get('/', requirePermissionOrAdmin('products.view'), getShopInfo, async (req, res) => {
    try {
        const b = branchScope(req, 'p');

        const [categoriesResult] = await pool.execute(
            `SELECT DISTINCT category FROM products p
             WHERE p.shop_id = ? AND p.parent_product_id IS NULL
               AND p.category IS NOT NULL${b.sql}`,
            [req.shopId, ...b.args]
        );

        const brm = branchScope(req, 'rm');
        const [rawMaterials] = await pool.execute(
            `SELECT rm.id, rm.name, rm.sku, rm.current_stock, rm.unit_of_measure
             FROM raw_materials rm
             WHERE rm.shop_id = ? AND rm.is_active = 1${brm.sql}
             ORDER BY rm.name ASC`,
            [req.shopId, ...brm.args]
        );

        res.render('products/index', {
            title: 'Products',
            categories: categoriesResult.map(r => r.category),
            rawMaterials: rawMaterials || [],
            shop: req.shop
        });
    } catch (err) {
        console.error('Error loading products page:', err);
        res.status(500).render('error', { title: 'Error', message: err.message });
    }
});

// ============================================================
// POST create new product — saves branch_id
// ============================================================
router.post('/', requirePermissionOrAdmin('products.create'), getShopInfo, async (req, res) => {
    const isSqlite = process.env.ELECTRON_START === '1' || process.env.DB_MODE === 'sqlite';
    let connection = null;
    let transactionStarted = false;

    try {
        const { name, brand, category, size, sku, barcode, ingredients, status = 'active' } = req.body;
        const productName = String(name || '').trim();
        if (!productName) throw productInputError('Product name is required.');

        const ingredientList = parseIngredients(ingredients);
        const sellingPrice = req.body.selling_price === undefined || req.body.selling_price === ''
            ? 0
            : Number(req.body.selling_price);
        if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
            throw productInputError('Selling price must be a non-negative number.');
        }
        if (req.businessTypeSlug === 'restaurant' && sellingPrice <= 0) {
            throw productInputError('Enter a selling price for the menu item.');
        }

        connection = isSqlite ? pool : await pool.getConnection();
        if (isSqlite) {
            await pool.query('START TRANSACTION');
        } else {
            await connection.beginTransaction();
        }
        transactionStarted = true;

        const productId = require('crypto').randomUUID();
        const branchId = isSuperAdmin(req) ? null : (req.branchId || null);
        await connection.execute(
            `INSERT INTO products
             (id, shop_id, branch_id, name, brand, category, size, sku, barcode, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                productId, req.shopId, branchId,
                productName, brand || null, category || null,
                size || null, sku || null, barcode || null, status
            ]
        );
        await saveIngredients(connection, req, productId, branchId, ingredientList);
        await connection.execute(
            `INSERT INTO inventory (id, shop_id, branch_id, product_id, current_quantity, avg_cost, selling_price)
             VALUES (?, ?, ?, ?, 0, 0, ?)`,
            [require('crypto').randomUUID(), req.shopId, branchId, productId, sellingPrice]
        );

        if (isSqlite) await pool.query('COMMIT');
        else await connection.commit();
        transactionStarted = false;
        res.json({ success: true, message: 'Product added successfully', productId });
    } catch (err) {
        if (transactionStarted) {
            try {
                if (isSqlite) await pool.query('ROLLBACK');
                else await connection.rollback();
            } catch (rollbackError) {
                console.error('Product create rollback failed:', rollbackError);
            }
        }
        console.error('Error creating product:', err);
        res.status(err.status || 500).json({ success: false, message: err.message });
    } finally {
        if (connection && !isSqlite) connection.release();
    }
});

// ============================================================
// GET product details for editing — branch-filtered
// ============================================================
router.get('/:id/edit', requirePermissionOrAdmin('products.view'), getShopInfo, async (req, res) => {
    try {
        const productId = req.params.id;
        const b = branchScope(req, 'p');

        const [products] = await pool.execute(
            `SELECT p.id, p.name, p.brand, p.category, p.size, p.sku, p.barcode, p.status, p.created_at
             FROM products p
             WHERE p.id = ? AND p.shop_id = ?${b.sql}`,
            [productId, req.shopId, ...b.args]
        );

        if (products.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }

        const [inventoryInfo] = await pool.execute(
            `SELECT current_quantity, avg_cost, selling_price FROM inventory WHERE product_id = ? AND shop_id = ?`,
            [productId, req.shopId]
        );

        const [ingredients] = await pool.execute(
            `SELECT i.raw_material_id, rm.name as raw_material_name, rm.sku as raw_material_sku,
                    rm.current_stock, rm.unit_of_measure, i.quantity_required, i.unit
             FROM ingredients i
             JOIN raw_materials rm ON i.raw_material_id = rm.id
             WHERE i.main_product_id = ? AND i.shop_id = ?`,
            [productId, req.shopId]
        );

        const brm = branchScope(req, 'rm');
        const [rawMaterials] = await pool.execute(
            `SELECT rm.id, rm.name, rm.sku, rm.current_stock, rm.unit_of_measure
             FROM raw_materials rm
             WHERE rm.shop_id = ? AND rm.is_active = 1${brm.sql}
             ORDER BY rm.name ASC`,
            [req.shopId, ...brm.args]
        );

        res.json({
            success: true,
            product: {
                ...products[0],
                current_quantity: inventoryInfo[0]?.current_quantity || 0,
                avg_cost: inventoryInfo[0]?.avg_cost || 0,
                selling_price: inventoryInfo[0]?.selling_price || 0
            },
            ingredients: ingredients || [],
            rawMaterials: rawMaterials || []
        });
    } catch (err) {
        console.error('Error fetching product for edit:', err);
        res.status(500).json({ success: false, message: 'Error loading product details: ' + err.message });
    }
});

// ============================================================
// DATATABLES — products (server-side)
// ============================================================
router.post('/datatables', requirePermissionOrAdmin('products.view'), getShopInfo, async (req, res) => {
    try {
        const draw = parseInt(req.body.draw) || 1;
        const start = parseInt(req.body.start) || 0;
        const length = parseInt(req.body.length) || 10;
        const searchValue = (req.body.search_val || '').trim();
        const category = (req.body.category || '').trim();
        const status = (req.body.status || '').trim();

        const b = branchScope(req, 'p');
        let where = `WHERE p.shop_id = ? AND p.parent_product_id IS NULL${b.sql}`;
        const params = [req.shopId, ...b.args];

        if (searchValue) {
            where += ` AND (p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.category LIKE ?)`;
            const like = `%${searchValue}%`;
            params.push(like, like, like, like);
        }
        if (category) { where += ` AND p.category = ?`; params.push(category); }
        if (status)   { where += ` AND p.status = ?`;   params.push(status); }

        const [countResult] = await pool.execute(
            `SELECT COUNT(*) as total FROM products p WHERE p.shop_id = ? AND p.parent_product_id IS NULL${b.sql}`,
            [req.shopId, ...b.args]
        );
        const totalRecords = countResult[0].total;

        const [filteredCount] = await pool.execute(
            `SELECT COUNT(*) as total FROM products p ${where}`, params
        );
        const filteredRecords = filteredCount[0].total;

        const columns = [
            'p.name', 'p.category', 'total_stock',
            'avg_cost', 'selling_price', 'last_purchase_price', 'p.status'
        ];
        let orderBy = 'ORDER BY p.created_at DESC';
        if (req.body.order && req.body.order.length) {
            const idx = parseInt(req.body.order[0].column);
            const dir = (req.body.order[0].dir || 'asc').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
            if (columns[idx]) orderBy = `ORDER BY ${columns[idx]} ${dir}`;
        }

        const sql = `
            SELECT p.id, p.name, p.brand, p.category, p.size, p.sku, p.barcode,
                   COALESCE(i.current_quantity, 0) as total_stock,
                   COALESCE(i.avg_cost, 0) as avg_cost,
                   COALESCE(i.selling_price, 0) as selling_price,
                   COALESCE((
                       SELECT si.unit_price FROM stock_in si
                       WHERE si.product_id = p.id
                       ORDER BY si.created_at DESC LIMIT 1
                   ), i.avg_cost, 0) as last_purchase_price,
                   COUNT(DISTINCT ing.raw_material_id) as ingredient_count,
                   p.status, p.created_at
            FROM products p
            LEFT JOIN inventory i ON p.id = i.product_id
            LEFT JOIN ingredients ing ON p.id = ing.main_product_id
            ${where}
            GROUP BY p.id, p.name, p.brand, p.category, p.size,
                     p.sku, p.barcode, p.status, p.created_at,
                     i.current_quantity, i.avg_cost, i.selling_price
            ${orderBy}
            LIMIT ? OFFSET ?`;
        const [rows] = await pool.execute(sql, [...params, length, start]);

        res.json({ draw, recordsTotal: totalRecords, recordsFiltered: filteredRecords, data: rows });
    } catch (err) {
        console.error('products datatables error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// PUT update product — branch-filtered
// ============================================================
router.put('/:id', requirePermissionOrAdmin('products.edit'), getShopInfo, async (req, res) => {
    let connection;
    try {
        const { name, brand, category, size, sku, barcode, ingredients, status } = req.body;
        const productId = req.params.id;
        const productName = String(name || '').trim();
        if (!productName) throw productInputError('Product name is required.');
        const ingredientList = parseIngredients(ingredients);
        const sellingPrice = req.body.selling_price === undefined || req.body.selling_price === ''
            ? null
            : Number(req.body.selling_price);
        if (sellingPrice !== null && (!Number.isFinite(sellingPrice) || sellingPrice < 0)) {
            throw productInputError('Selling price must be a non-negative number.');
        }
        if (req.businessTypeSlug === 'restaurant' && (!sellingPrice || sellingPrice <= 0)) {
            throw productInputError('Enter a selling price for the menu item.');
        }
        const b = branchScope(req, 'p');

        const [products] = await pool.execute(
            `SELECT p.id, p.branch_id FROM products p
             WHERE p.id = ? AND p.shop_id = ?${b.sql}`,
            [productId, req.shopId, ...b.args]
        );

        if (products.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }

        const productBranchId = products[0].branch_id || req.branchId || null;
        connection = await pool.getConnection();
        await connection.beginTransaction();
        try {
            await connection.execute(
                `UPDATE products SET name = ?, brand = ?, category = ?, size = ?, sku = ?, barcode = ?, status = ?, updated_at = NOW()
                 WHERE id = ? AND shop_id = ?`,
                [productName, brand || null, category || null, size || null, sku || null, barcode || null, status || 'active', productId, req.shopId]
            );
            if (sellingPrice !== null) {
                await connection.execute(
                    `INSERT INTO inventory
                     (id, shop_id, branch_id, product_id, current_quantity, avg_cost, selling_price)
                     VALUES (?, ?, ?, ?, 0, 0, ?)
                     ON DUPLICATE KEY UPDATE selling_price = VALUES(selling_price), updated_at = NOW()`,
                    [require('crypto').randomUUID(), req.shopId, productBranchId, productId, sellingPrice]
                );
            }
            await connection.execute(
                `DELETE FROM ingredients WHERE main_product_id = ? AND shop_id = ?`,
                [productId, req.shopId]
            );
            await saveIngredients(connection, req, productId, productBranchId, ingredientList);
            await connection.commit();
            res.json({ success: true, message: 'Product updated successfully' });
        } catch (error) {
            await connection.rollback();
            throw error;
        }
    } catch (err) {
        console.error('Error updating product:', err);
        res.status(err.status || 500).json({ success: false, message: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// ============================================================
// POST add stock — stamp branch on stock_in, raw_material_stock_movements,
//                  supplier_balance, supplier_transactions
// ============================================================
router.post('/:id/stock', requirePermissionOrAdmin('inventory.stock_in'), getShopInfo, denyRestaurantFinishedStock, async (req, res) => {
    try {
        const { stock_entries } = req.body;
        const productId = req.params.id;

        if (!stock_entries || !Array.isArray(stock_entries) || stock_entries.length === 0) {
            return res.status(400).json({ success: false, message: 'At least one stock entry is required' });
        }

        const b = branchScope(req, 'p');
        const [products] = await pool.execute(
            `SELECT p.id, p.branch_id FROM products p
             WHERE p.id = ? AND p.shop_id = ?${b.sql}`,
            [productId, req.shopId, ...b.args]
        );

        if (products.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }

        const productBranchId = products[0].branch_id || req.branchId || null;

        await pool.query('START TRANSACTION');

        try {
            let totalQuantity = 0;
            let totalValue = 0;
            const supplierTransactions = [];

            for (const entry of stock_entries) {
                const { batch_number, quantity, buying_price, selling_price, expiry_date, supplier_id, notes } = entry;

                if (!quantity || !buying_price) {
                    throw new Error('Quantity and buying price are required for each entry');
                }

                const qty = parseFloat(quantity);
                const buyingPrice = parseFloat(buying_price);
                const sellingPrice = parseFloat(selling_price) || buyingPrice * 1.3;
                const entryValue = qty * buyingPrice;

                await pool.execute(
                    `INSERT INTO stock_in
                     (id, shop_id, branch_id, product_id, batch_number, quantity, unit_price, buying_price, selling_price, expiry_date, supplier_id, notes, received_by)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        require('crypto').randomUUID(), req.shopId, productBranchId,
                        productId, batch_number || null, qty,
                        buyingPrice, buyingPrice, sellingPrice, expiry_date || null,
                        supplier_id || null, notes || null, req.session.userId
                    ]
                );

                if (supplier_id) {
                    supplierTransactions.push({ supplier_id, amount: entryValue, description: `Stock purchase for ${batch_number || 'N/A'}` });
                }

                totalQuantity += qty;
                totalValue += entryValue;

                const [ingredients] = await pool.execute(
                    `SELECT i.raw_material_id, rm.name, rm.current_stock, i.quantity_required, i.unit
                     FROM ingredients i
                     JOIN raw_materials rm ON i.raw_material_id = rm.id
                     WHERE i.main_product_id = ? AND i.shop_id = ?`,
                    [productId, req.shopId]
                );

                if (ingredients && ingredients.length > 0) {
                    for (const ingredient of ingredients) {
                        const requiredQuantity = parseFloat(ingredient.quantity_required) * qty;
                        if (ingredient.current_stock < requiredQuantity) {
                            throw new Error(`Insufficient raw material: ${ingredient.name}. Required: ${requiredQuantity}, Available: ${ingredient.current_stock}`);
                        }

                        await pool.execute(
                            `UPDATE raw_materials SET current_stock = current_stock - ? WHERE id = ? AND shop_id = ?`,
                            [requiredQuantity, ingredient.raw_material_id, req.shopId]
                        );

                        await pool.execute(
                            `INSERT INTO raw_material_stock_movements
                             (id, shop_id, branch_id, raw_material_id, batch_number, movement_type, quantity, unit_cost, reference_type, reference_id, movement_date, created_by)
                             VALUES (?, ?, ?, ?, ?, 'out', ?, (SELECT cost_price FROM raw_materials WHERE id = ?), 'production', ?, CURDATE(), ?)`,
                            [
                                require('crypto').randomUUID(), req.shopId, productBranchId,
                                ingredient.raw_material_id,
                                batch_number || `PROD-${productId.slice(0, 8)}`,
                                requiredQuantity, ingredient.raw_material_id,
                                productId, req.session.userId
                            ]
                        );
                    }
                }
            }

            // Update supplier balances — branch-aware
            for (const transaction of supplierTransactions) {
                await pool.execute(
                    `INSERT INTO supplier_transactions (id, shop_id, branch_id, supplier_id, type, amount, description)
                     VALUES (?, ?, ?, ?, 'debit', ?, ?)`,
                    [
                        require('crypto').randomUUID(), req.shopId, productBranchId,
                        transaction.supplier_id, transaction.amount, transaction.description
                    ]
                );

                const [balanceCheck] = await pool.execute(
                    `SELECT id FROM supplier_balance WHERE shop_id = ? AND supplier_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                    [req.shopId, transaction.supplier_id, productBranchId]
                );

                if (balanceCheck.length === 0) {
                    await pool.execute(
                        `INSERT INTO supplier_balance (id, shop_id, branch_id, supplier_id, total_debit)
                         VALUES (?, ?, ?, ?, ?)`,
                        [require('crypto').randomUUID(), req.shopId, productBranchId, transaction.supplier_id, transaction.amount]
                    );
                } else {
                    await pool.execute(
                        `UPDATE supplier_balance SET total_debit = total_debit + ?, updated_at = NOW()
                         WHERE shop_id = ? AND supplier_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                        [transaction.amount, req.shopId, transaction.supplier_id, productBranchId]
                    );
                }
            }

            // Update inventory — branch-aware
            const [inventoryCheck] = await pool.execute(
                `SELECT current_quantity, avg_cost, selling_price FROM inventory
                 WHERE product_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                [productId, req.shopId, productBranchId]
            );

            if (inventoryCheck.length === 0) {
                const avgSellingPrice = stock_entries.reduce((sum, entry) => sum + (parseFloat(entry.selling_price) || parseFloat(entry.buying_price) * 1.3), 0) / stock_entries.length;
                await pool.execute(
                    `INSERT INTO inventory (id, shop_id, branch_id, product_id, current_quantity, avg_cost, selling_price)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [
                        require('crypto').randomUUID(), req.shopId, productBranchId,
                        productId, totalQuantity, totalValue / totalQuantity, avgSellingPrice
                    ]
                );
            } else {
                const currentQty = parseFloat(inventoryCheck[0].current_quantity);
                const currentAvg = parseFloat(inventoryCheck[0].avg_cost);
                const newAvg = ((currentQty * currentAvg) + totalValue) / (currentQty + totalQuantity);

                const hasNewSellingPrices = stock_entries.some(entry => entry.selling_price);
                let updateQuery = `UPDATE inventory SET current_quantity = current_quantity + ?, avg_cost = ?, updated_at = NOW()`;
                const queryParams = [totalQuantity, newAvg];

                if (hasNewSellingPrices) {
                    let totalSellingValue = 0;
                    stock_entries.forEach(entry => {
                        const sp = parseFloat(entry.selling_price) || parseFloat(entry.buying_price) * 1.3;
                        totalSellingValue += parseFloat(entry.quantity) * sp;
                    });
                    const weightedSellingPrice = totalSellingValue / totalQuantity;
                    updateQuery += `, selling_price = ?`;
                    queryParams.push(weightedSellingPrice);
                }

                updateQuery += ` WHERE product_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)`;
                queryParams.push(productId, req.shopId, productBranchId);
                await pool.execute(updateQuery, queryParams);
            }

            await pool.query('COMMIT');
            res.json({ success: true, message: `${stock_entries.length} stock entries added successfully` });
        } catch (error) {
            await pool.query('ROLLBACK');
            throw error;
        }
    } catch (err) {
        console.error('Error adding stock:', err);
        res.status(500).json({ success: false, message: err.message || 'Error adding stock' });
    }
});

// ============================================================
// GET stock ledger — branch-filtered
// ============================================================
router.get('/:id/ledger', requirePermissionOrAdmin('products.view'), getShopInfo, async (req, res) => {
    try {
        const productId = req.params.id;
        const b = branchScope(req, 'p');

        const [products] = await pool.execute(
            `SELECT p.id, p.name, p.brand, p.category, p.size, p.sku, COALESCE(i.current_quantity, 0) as total_stock
             FROM products p LEFT JOIN inventory i ON p.id = i.product_id
             WHERE p.id = ? AND p.shop_id = ?${b.sql}`,
            [productId, req.shopId, ...b.args]
        );

        if (products.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }

        const bsi = branchScope(req, 'si');
        const [ledger] = await pool.execute(
            `SELECT si.id, si.batch_number, si.quantity, si.selling_price, si.buying_price,
                CAST(si.unit_price AS DECIMAL(10,2)) as unit_price,
                CAST((si.quantity * si.unit_price) AS DECIMAL(12,2)) as total_value,
                si.expiry_date, s.name as supplier_name, u.name as received_by,
                si.notes, si.created_at as date_added, 'stock_in' AS entry_type
             FROM stock_in si
             LEFT JOIN suppliers s ON si.supplier_id = s.id
             LEFT JOIN users u ON si.received_by = u.id
             WHERE si.product_id = ? AND si.shop_id = ?${bsi.sql}
             ORDER BY si.created_at DESC`,
            [productId, req.shopId, ...bsi.args]
        );
        const [transfers] = await pool.execute(
            `SELECT CONCAT('transfer:', ti.id) AS id,
                    CASE WHEN ti.source_item_id = ? THEN CONCAT('Transfer out to ', db.name)
                         ELSE CONCAT('Transfer in from ', sb.name) END AS batch_number,
                    CASE WHEN ti.source_item_id = ? THEN -ti.quantity ELSE ti.quantity END AS quantity,
                    0 AS selling_price, 0 AS buying_price, 0 AS unit_price, 0 AS total_value,
                    NULL AS expiry_date, NULL AS supplier_name, u.name AS received_by,
                    CONCAT('Branch transfer ', t.transfer_number) AS notes,
                    t.created_at AS date_added, 'transfer' AS entry_type
             FROM inventory_transfer_items ti
             JOIN inventory_transfers t ON t.id = ti.transfer_id AND t.shop_id = ti.shop_id
             JOIN branches sb ON sb.id = t.source_branch_id
             JOIN branches db ON db.id = t.destination_branch_id
             LEFT JOIN users u ON u.id = t.created_by
             WHERE ti.shop_id = ? AND ti.item_type = 'product'
               AND (ti.source_item_id = ? OR ti.destination_item_id = ?)`,
            [productId, productId, req.shopId, productId, productId]
        );
        const ledgerEntries = [...(ledger || []), ...(transfers || [])]
            .sort((a, b) => new Date(b.date_added) - new Date(a.date_added));

        res.json({
            success: true,
            product: products[0],
            ledger: ledgerEntries,
            totalEntries: ledgerEntries.length,
            shop: req.shop
        });
    } catch (err) {
        console.error('Error fetching stock ledger:', err);
        res.status(500).json({ success: false, message: 'Error loading stock ledger' });
    }
});

// ============================================================
// DELETE stock entry — branch-filtered
// ============================================================
router.delete('/stock/:stockId', requirePermissionOrAdmin('inventory.adjust'), getShopInfo, denyRestaurantFinishedStock, async (req, res) => {
    try {
        const stockId = req.params.stockId;
        const bsi = branchScope(req, 'si');
        await pool.query('START TRANSACTION');

        try {
            const [stockEntries] = await pool.execute(
                `SELECT si.product_id, si.quantity, si.unit_price, si.buying_price, si.selling_price, si.supplier_id, si.branch_id
                 FROM stock_in si
                 WHERE si.id = ? AND si.shop_id = ?${bsi.sql}`,
                [stockId, req.shopId, ...bsi.args]
            );

            if (stockEntries.length === 0) {
                await pool.query('ROLLBACK');
                return res.status(404).json({ success: false, message: 'Stock entry not found' });
            }

            const stockEntry = stockEntries[0];
            const totalValue = parseFloat(stockEntry.quantity) * parseFloat(stockEntry.unit_price);
            const entryBranchId = stockEntry.branch_id || req.branchId || null;

            await pool.execute(`DELETE FROM stock_in WHERE id = ? AND shop_id = ?`, [stockId, req.shopId]);

            await pool.execute(
                `UPDATE inventory SET current_quantity = current_quantity - ?, updated_at = NOW()
                 WHERE product_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                [stockEntry.quantity, stockEntry.product_id, req.shopId, entryBranchId]
            );

            if (stockEntry.supplier_id) {
                await pool.execute(
                    `UPDATE supplier_balance SET total_debit = total_debit - ?, updated_at = NOW()
                     WHERE supplier_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                    [totalValue, stockEntry.supplier_id, req.shopId, entryBranchId]
                );

                await pool.execute(
                    `INSERT INTO supplier_transactions (id, shop_id, branch_id, supplier_id, type, amount, description)
                     VALUES (?, ?, ?, ?, 'credit', ?, 'Stock entry deletion reversal')`,
                    [require('crypto').randomUUID(), req.shopId, entryBranchId, stockEntry.supplier_id, totalValue]
                );
            }

            await pool.query('COMMIT');
            res.json({ success: true, message: 'Stock entry deleted successfully' });
        } catch (error) {
            await pool.query('ROLLBACK');
            throw error;
        }
    } catch (err) {
        console.error('Error deleting stock entry:', err);
        res.status(500).json({ success: false, message: 'Error deleting stock entry' });
    }
});

// ============================================================
// GET product statistics — branch-filtered
// ============================================================
router.get('/stats', requirePermissionOrAdmin('products.view'), getShopInfo, async (req, res) => {
    try {
        const b = branchScope(req, 'p');

        const [productsCount] = await pool.execute(
            `SELECT COUNT(*) as total FROM products p WHERE p.shop_id = ? AND p.status = 'active'${b.sql}`,
            [req.shopId, ...b.args]
        );

        const [stockResult] = await pool.execute(
            `SELECT COALESCE(SUM(i.current_quantity), 0) as total_quantity,
                    COALESCE(SUM(i.current_quantity * i.avg_cost), 0) as total_value
             FROM inventory i JOIN products p ON i.product_id = p.id
             WHERE p.shop_id = ? AND p.status = 'active'${b.sql}`,
            [req.shopId, ...b.args]
        );

        const [withIngredients] = await pool.execute(
            `SELECT COUNT(DISTINCT p.id) as total FROM products p JOIN ingredients i ON p.id = i.main_product_id
             WHERE p.shop_id = ? AND p.status = 'active'${b.sql}`,
            [req.shopId, ...b.args]
        );

        const [lowStock] = await pool.execute(
            `SELECT COUNT(*) as total FROM inventory i JOIN products p ON i.product_id = p.id
             WHERE p.shop_id = ? AND p.status = 'active' AND i.current_quantity <= 5${b.sql}`,
            [req.shopId, ...b.args]
        );

        res.json({
            success: true,
            stats: {
                totalProducts: productsCount[0].total || 0,
                totalStock: stockResult[0].total_quantity || 0,
                totalValue: '₨' + (stockResult[0].total_value || 0).toLocaleString('en-IN'),
                withIngredients: withIngredients[0].total || 0,
                lowStockCount: lowStock[0].total || 0
            }
        });
    } catch (err) {
        console.error('Error fetching product stats:', err);
        res.status(500).json({ success: false, message: 'Error fetching product statistics' });
    }
});

// ============================================================
// GET suppliers for dropdown — branch-filtered
// ============================================================
router.get('/suppliers/list', requirePermissionOrAdmin('products.view'), getShopInfo, async (req, res) => {
    try {
        const b = branchScope(req, 's');
        const [suppliers] = await pool.execute(
            `SELECT s.id, s.name, s.contact_person, s.phone
             FROM suppliers s
             WHERE s.shop_id = ? AND s.status = 'active'${b.sql}
             ORDER BY s.name ASC`,
            [req.shopId, ...b.args]
        );
        res.json({ success: true, suppliers: suppliers || [] });
    } catch (err) {
        console.error('Error fetching suppliers:', err);
        res.status(500).json({ success: false, message: 'Error loading suppliers' });
    }
});

// ============================================================
// POST toggle product status — branch-filtered
// ============================================================
router.post('/:id/toggle-status', requirePermissionOrAdmin('products.edit'), getShopInfo, async (req, res) => {
    try {
        const productId = req.params.id;
        const b = branchScope(req, 'p');
        const [products] = await pool.execute(
            `SELECT p.status FROM products p WHERE p.id = ? AND p.shop_id = ?${b.sql}`,
            [productId, req.shopId, ...b.args]
        );

        if (products.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }

        const newStatus = products[0].status === 'active' ? 'inactive' : 'active';
        await pool.execute(
            `UPDATE products SET status = ?, updated_at = NOW() WHERE id = ? AND shop_id = ?`,
            [newStatus, productId, req.shopId]
        );

        res.json({ success: true, message: `Product ${newStatus === 'active' ? 'activated' : 'deactivated'} successfully`, newStatus });
    } catch (err) {
        console.error('Error toggling product status:', err);
        res.status(500).json({ success: false, message: 'Error updating product status' });
    }
});

// ============================================================
// GET active products list — branch-filtered
// ============================================================
router.get('/list/active', requirePermissionOrAdmin('products.view'), getShopInfo, async (req, res) => {
    try {
        const b = branchScope(req, 'p');
        const [products] = await pool.execute(
            `SELECT p.id, p.name, p.brand, p.category, p.sku,
                COALESCE(i.current_quantity, 0) as current_stock,
                COALESCE(i.selling_price, 0) as selling_price,
                COALESCE(i.avg_cost, 0) as avg_cost
             FROM products p LEFT JOIN inventory i ON p.id = i.product_id
             WHERE p.shop_id = ? AND p.status = 'active'${b.sql}
             ORDER BY p.name ASC`,
            [req.shopId, ...b.args]
        );
        res.json({ success: true, products: products || [] });
    } catch (err) {
        console.error('Error fetching active products:', err);
        res.status(500).json({ success: false, message: 'Error fetching active products' });
    }
});

// ============================================================
// GET bulk stock addition page — branch-filtered
// ============================================================
router.get('/stock/add', requirePermissionOrAdmin('inventory.stock_in'), getShopInfo, denyRestaurantFinishedStock, async (req, res) => {
    try {
        const b = branchScope(req, 'p');
        const [products] = await pool.execute(
            `SELECT p.id, p.name, p.brand, p.category, p.sku, COALESCE(i.current_quantity, 0) as current_stock
             FROM products p LEFT JOIN inventory i ON p.id = i.product_id
             WHERE p.shop_id = ? AND p.status = 'active'${b.sql}
             ORDER BY p.name ASC`,
            [req.shopId, ...b.args]
        );

        const bs = branchScope(req, 's');
        const [suppliers] = await pool.execute(
            `SELECT s.id, s.name, s.contact_person, s.phone
             FROM suppliers s
             WHERE s.shop_id = ? AND s.status = 'active'${bs.sql}
             ORDER BY s.name ASC`,
            [req.shopId, ...bs.args]
        );

        res.render('products/add-stock', {
            title: 'Add Stock',
            products: products || [],
            suppliers: suppliers || [],
            shop: req.shop
        });
    } catch (err) {
        console.error('Error loading stock addition page:', err);
        res.status(500).render('error', { title: 'Error', message: 'Error loading stock addition page' });
    }
});

// ============================================================
// POST bulk stock — branch-aware everywhere
// ============================================================
router.post('/stock/bulk', requirePermissionOrAdmin('inventory.stock_in'), getShopInfo, denyRestaurantFinishedStock, async (req, res) => {
    try {
        const { stock_entries, supplier_id, batch_number, transaction_type, payment_amount, notes } = req.body;

        if (!stock_entries || !Array.isArray(stock_entries) || stock_entries.length === 0) {
            return res.status(400).json({ success: false, message: 'Please add at least one product with quantity' });
        }

        const productBranchId = req.branchId || null;

        let validatedSupplierId = null;
        if (supplier_id && supplier_id.trim() !== '') {
            const bs = branchScope(req, 's');
            const [supplierCheck] = await pool.execute(
                `SELECT s.id FROM suppliers s WHERE s.id = ? AND s.shop_id = ?${bs.sql}`,
                [supplier_id, req.shopId, ...bs.args]
            );
            if (supplierCheck.length === 0) {
                return res.status(400).json({ success: false, message: 'Invalid supplier selected. Please select a valid supplier.' });
            }
            validatedSupplierId = supplier_id;
        }

        let totalBuyingValue = 0;
        const results = [];

        await pool.query('START TRANSACTION');

        try {
            async function recordSupplierTransaction(supplierId, type, amount, description) {
                await pool.execute(
                    `INSERT INTO supplier_transactions (id, shop_id, branch_id, supplier_id, type, amount, description, created_by)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [require('crypto').randomUUID(), req.shopId, productBranchId, supplierId, type, amount, description, req.session.userId]
                );

                const [balanceCheck] = await pool.execute(
                    `SELECT id FROM supplier_balance WHERE shop_id = ? AND supplier_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                    [req.shopId, supplierId, productBranchId]
                );

                if (balanceCheck.length === 0) {
                    await pool.execute(
                        `INSERT INTO supplier_balance (id, shop_id, branch_id, supplier_id, total_debit, total_credit)
                         VALUES (?, ?, ?, ?, ?, ?)`,
                        [require('crypto').randomUUID(), req.shopId, productBranchId, supplierId, type === 'debit' ? amount : 0, type === 'credit' ? amount : 0]
                    );
                } else {
                    if (type === 'debit') {
                        await pool.execute(
                            `UPDATE supplier_balance SET total_debit = total_debit + ?, updated_at = NOW()
                             WHERE shop_id = ? AND supplier_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                            [amount, req.shopId, supplierId, productBranchId]
                        );
                    } else {
                        await pool.execute(
                            `UPDATE supplier_balance SET total_credit = total_credit + ?, updated_at = NOW()
                             WHERE shop_id = ? AND supplier_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                            [amount, req.shopId, supplierId, productBranchId]
                        );
                    }
                }
            }

            async function getSupplierBalance(supplierId) {
                const [balance] = await pool.execute(
                    `SELECT total_debit, total_credit, (total_debit - total_credit) as balance
                     FROM supplier_balance
                     WHERE supplier_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                    [supplierId, req.shopId, productBranchId]
                );
                return balance[0] || { total_debit: 0, total_credit: 0, balance: 0 };
            }

            for (const entry of stock_entries) {
                const { product_id, quantity, buying_price, selling_price } = entry;

                if (!product_id || !quantity || !buying_price || parseFloat(quantity) <= 0 || parseFloat(buying_price) <= 0) {
                    continue;
                }

                const qty = parseFloat(quantity);
                const buyingPrice = parseFloat(buying_price);
                const sellingPrice = parseFloat(selling_price) || buyingPrice * 1.3;
                const entryBuyingValue = qty * buyingPrice;
                totalBuyingValue += entryBuyingValue;

                if (validatedSupplierId) {
                    await pool.execute(
                        `INSERT INTO stock_in
                        (id, shop_id, branch_id, product_id, batch_number, quantity, unit_price, buying_price, selling_price, total_buying_value, supplier_id, notes, received_by)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                        [
                            require('crypto').randomUUID(), req.shopId, productBranchId,
                            product_id, batch_number || null, qty,
                            buyingPrice, buyingPrice, sellingPrice, entryBuyingValue,
                            validatedSupplierId, notes || null, req.session.userId
                        ]
                    );
                } else {
                    await pool.execute(
                        `INSERT INTO stock_in
                        (id, shop_id, branch_id, product_id, batch_number, quantity, unit_price, buying_price, selling_price, total_buying_value, supplier_id, notes, received_by)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
                        [
                            require('crypto').randomUUID(), req.shopId, productBranchId,
                            product_id, batch_number || null, qty,
                            buyingPrice, buyingPrice, sellingPrice, entryBuyingValue,
                            notes || null, req.session.userId
                        ]
                    );
                }

                const [inventoryCheck] = await pool.execute(
                    `SELECT current_quantity, avg_cost FROM inventory
                     WHERE product_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                    [product_id, req.shopId, productBranchId]
                );

                if (inventoryCheck.length === 0) {
                    await pool.execute(
                        `INSERT INTO inventory (id, shop_id, branch_id, product_id, current_quantity, avg_cost, selling_price)
                         VALUES (?, ?, ?, ?, ?, ?, ?)`,
                        [require('crypto').randomUUID(), req.shopId, productBranchId, product_id, qty, buyingPrice, sellingPrice]
                    );
                } else {
                    const currentQty = parseFloat(inventoryCheck[0].current_quantity);
                    const currentAvg = parseFloat(inventoryCheck[0].avg_cost);
                    const newAvg = ((currentQty * currentAvg) + entryBuyingValue) / (currentQty + qty);

                    await pool.execute(
                        `UPDATE inventory SET current_quantity = current_quantity + ?, avg_cost = ?, selling_price = COALESCE(?, selling_price), updated_at = NOW()
                         WHERE product_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
                        [qty, newAvg, sellingPrice > 0 ? sellingPrice : null, product_id, req.shopId, productBranchId]
                    );
                }

                const [productInfo] = await pool.execute(`SELECT name FROM products WHERE id = ?`, [product_id]);

                results.push({
                    product_id, product_name: productInfo[0]?.name || 'Unknown',
                    quantity: qty, buying_price: buyingPrice, selling_price: sellingPrice,
                    buying_total: entryBuyingValue
                });
            }

            const paymentAmount = parseFloat(payment_amount) || 0;

            if (validatedSupplierId) {
                const transactionAmount = totalBuyingValue;

                if (transaction_type === 'credit') {
                    await recordSupplierTransaction(validatedSupplierId, 'debit', transactionAmount, `Credit purchase - Batch: ${batch_number || 'No batch'}`);
                } else if (transaction_type === 'cash') {
                    await recordSupplierTransaction(validatedSupplierId, 'debit', transactionAmount, `Cash purchase - Batch: ${batch_number || 'No batch'}`);
                    await recordSupplierTransaction(validatedSupplierId, 'credit', paymentAmount, `Cash payment for batch: ${batch_number || 'No batch'}`);
                } else if (transaction_type === 'partial') {
                    await recordSupplierTransaction(validatedSupplierId, 'debit', transactionAmount, `Purchase with partial payment - Batch: ${batch_number || 'No batch'}`);
                    await recordSupplierTransaction(validatedSupplierId, 'credit', paymentAmount, `Partial payment for batch: ${batch_number || 'No batch'}`);
                }

                const [supplierInfo] = await pool.execute(`SELECT name FROM suppliers WHERE id = ?`, [validatedSupplierId]);

                results.push({
                    supplier: supplierInfo[0]?.name || 'Unknown',
                    transaction_type: transaction_type,
                    total_purchase: totalBuyingValue,
                    payment_made: paymentAmount,
                    balance_after: (await getSupplierBalance(validatedSupplierId)).balance
                });
            } else {
                results.push({
                    supplier: 'No Supplier (Self Purchase)',
                    transaction_type: 'cash',
                    total_purchase: totalBuyingValue,
                    payment_made: paymentAmount
                });
            }

            await pool.query('COMMIT');

            res.json({
                success: true,
                message: `Stock added successfully for ${results.length - 1} products`,
                results: results,
                total_buying_value: totalBuyingValue,
                batch_number: batch_number,
                receipt_id: Date.now().toString()
            });

        } catch (error) {
            await pool.query('ROLLBACK');
            console.error('Transaction error:', error);
            throw error;
        }
    } catch (err) {
        console.error('Error adding bulk stock:', err);
        res.status(500).json({ success: false, message: err.message || 'Error adding stock' });
    }
});

// ============================================================
// GET stock receipt (no DB writes — unchanged)
// ============================================================
router.get('/stock/receipt/:receiptId', requirePermissionOrAdmin('inventory.view'), getShopInfo, async (req, res) => {
    try {
        const { receiptId } = req.params;
        const { batch_number, supplier_id, total_buying_value, payment_amount, transaction_type, results } = req.query;

        const [userInfo] = await pool.execute(`SELECT name FROM users WHERE id = ?`, [req.session.userId]);
        const [shopInfo] = await pool.execute(`SELECT name, address, phone FROM shops WHERE id = ?`, [req.shopId]);

        let parsedResults = [];
        if (results) parsedResults = JSON.parse(decodeURIComponent(results));

        let totalValue = parseFloat(total_buying_value) || 0;
        if (totalValue === 0 && Array.isArray(parsedResults)) {
            parsedResults.forEach(item => {
                if (item.buying_total) totalValue += parseFloat(item.buying_total);
            });
        }

        res.render('products/stock-receipt', {
            title: 'Stock Receipt',
            receipt_id: receiptId, batch_number, supplier_id,
            total_value: totalValue, payment_amount, transaction_type,
            results: parsedResults,
            user: userInfo[0] || { name: 'Unknown' },
            shop: { ...req.shop, ...shopInfo[0] },
            printDate: new Date().toLocaleDateString('en-US', {
                year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'
            })
        });
    } catch (err) {
        console.error('Error generating receipt:', err);
        res.status(500).render('error', { title: 'Error', message: 'Error generating receipt' });
    }
});

// ============================================================
// GET supplier balance — branch-filtered
// ============================================================
router.get('/suppliers/:id/balance', requirePermissionOrAdmin('products.view'), getShopInfo, async (req, res) => {
    try {
        const supplierId = req.params.id;

        const [balance] = await pool.execute(
            `SELECT total_debit, total_credit, (total_debit - total_credit) as balance
             FROM supplier_balance
             WHERE supplier_id = ? AND shop_id = ? AND (branch_id = ? OR branch_id IS NULL)`,
            [supplierId, req.shopId, req.branchId || null]
        );

        res.json({
            success: true,
            balance: balance[0] || { total_debit: 0, total_credit: 0, balance: 0 }
        });
    } catch (err) {
        console.error('Error fetching supplier balance:', err);
        res.status(500).json({ success: false, message: 'Error fetching supplier balance' });
    }
});

// ============================================================
// GET product details with pricing — branch-filtered
// ============================================================
router.get('/:id/details', requirePermissionOrAdmin('products.view'), getShopInfo, async (req, res) => {
    try {
        const productId = req.params.id;
        const b = branchScope(req, 'p');

        const [products] = await pool.execute(
            `SELECT p.id, p.name, p.brand, p.category, p.size, p.sku, p.barcode,
                COALESCE(i.current_quantity, 0) as current_stock,
                COALESCE(i.avg_cost, 0) as avg_cost, p.status
             FROM products p LEFT JOIN inventory i ON p.id = i.product_id
             WHERE p.id = ? AND p.shop_id = ?${b.sql}`,
            [productId, req.shopId, ...b.args]
        );

        if (products.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }

        const bsi = branchScope(req, 'si');
        const [lastPurchase] = await pool.execute(
            `SELECT si.unit_price FROM stock_in si
             WHERE si.product_id = ? AND si.shop_id = ?${bsi.sql}
             ORDER BY si.created_at DESC LIMIT 1`,
            [productId, req.shopId, ...bsi.args]
        );

        const [ingredients] = await pool.execute(
            `SELECT i.raw_material_id, rm.name as raw_material_name, rm.sku as raw_material_sku,
                    rm.current_stock, rm.unit_of_measure, i.quantity_required, i.unit
             FROM ingredients i JOIN raw_materials rm ON i.raw_material_id = rm.id
             WHERE i.main_product_id = ? AND i.shop_id = ?`,
            [productId, req.shopId]
        );

        res.json({
            success: true,
            product: {
                ...products[0],
                last_purchase_price: lastPurchase[0]?.unit_price || products[0].avg_cost || 0,
                ingredients: ingredients || []
            }
        });
    } catch (err) {
        console.error('Error fetching product details:', err);
        res.status(500).json({ success: false, message: 'Error loading product details: ' + err.message });
    }
});

module.exports = router;