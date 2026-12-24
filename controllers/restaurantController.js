const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const permissionHelper = require('../helpers/permissionHelper');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

const router = express.Router();
const newId = () => crypto.randomUUID();
const allowedOrderTypes = new Set(['dine_in', 'takeout', 'delivery']);
const allowedPaymentMethods = new Set(['cash', 'card', 'easypaisa', 'bank', 'other']);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => {
  throw new RequestError(status, message);
};

const numberValue = (value, label, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    fail(400, `${label} must be a number between ${min} and ${max}`);
  }
  return parsed;
};

const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const quantityValue = (value, label, options = {}) => {
  const parsed = numberValue(value, label, options);
  if (Number(parsed.toFixed(3)) !== parsed) fail(400, `${label} supports up to 3 decimal places.`);
  return parsed;
};

const branchScope = (req, alias, allBranches = false) => {
  if (allBranches && req.restaurantCanSeeAllBranches) return { sql: '', params: [] };
  const branchId = req.restaurantBranchId;
  if (!branchId) return { sql: ` AND ${alias}.branch_id IS NULL`, params: [] };
  return { sql: ` AND (${alias}.branch_id = ? OR ${alias}.branch_id IS NULL)`, params: [branchId] };
};

const exactBranchScope = (req, alias) => {
  const branchId = req.restaurantBranchId;
  return branchId
    ? { sql: ` AND ${alias}.branch_id = ?`, params: [branchId] }
    : { sql: ` AND ${alias}.branch_id IS NULL`, params: [] };
};

const normalizeModifiers = (value, label, minimumPrice) => {
  let list = value;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      fail(400, `${label} must be valid JSON.`);
    }
  }
  if (list === undefined || list === null) list = [];
  if (!Array.isArray(list) || list.length > 20) fail(400, `${label} must be a list of up to 20 options.`);

  const seenNames = new Set();
  const seenIds = new Set();
  return list.map((option) => {
    if (!option || typeof option !== 'object' || Array.isArray(option)) {
      fail(400, `Each ${label.toLowerCase()} option must include a name, price, and recipe.`);
    }
    const name = String(option.name || '').trim();
    if (!name || name.length > 100) fail(400, `Each ${label.toLowerCase()} option needs a name up to 100 characters.`);
    const normalizedName = name.toLowerCase();
    if (seenNames.has(normalizedName)) fail(400, `${label} names must be unique.`);
    seenNames.add(normalizedName);
    const id = option.id == null || option.id === '' ? null : String(option.id);
    if (id && (id.length > 36 || seenIds.has(id))) fail(400, `${label} contains an invalid or repeated option id.`);
    if (id) seenIds.add(id);
    const price = roundMoney(numberValue(option.price, `${label} price`, { min: minimumPrice, max: 99999999.99 }));
    const recipe = option.ingredients;
    if (!Array.isArray(recipe) || !recipe.length || recipe.length > 100) {
      fail(400, `Add at least one ingredient to each ${label.toLowerCase()} recipe.`);
    }
    const seenMaterials = new Set();
    const ingredients = recipe.map((ingredient) => {
      const rawMaterialId = String(ingredient?.raw_material_id || '');
      const quantity = quantityValue(ingredient?.quantity ?? ingredient?.quantity_required, 'Ingredient quantity', {
        min: 0.001,
        max: 9999999.999,
      });
      const unit = String(ingredient?.unit || '').trim();
      if (!rawMaterialId || rawMaterialId.length > 36 || !unit || unit.length > 50) {
        fail(400, 'Each modifier ingredient needs a valid material and unit.');
      }
      if (seenMaterials.has(rawMaterialId)) fail(400, 'Each raw material can only appear once in a modifier recipe.');
      seenMaterials.add(rawMaterialId);
      return { rawMaterialId, quantity, unit };
    });
    return { id, name, price, ingredients };
  });
};

const withTransaction = async (operation) => {
  const connection = await pool.getConnection();
  let started = false;
  try {
    await connection.beginTransaction();
    started = true;
    const result = await operation(connection);
    await connection.commit();
    started = false;
    return result;
  } catch (error) {
    if (started) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const handle = (label, operation) => async (req, res, next) => {
  try {
    await operation(req, res);
  } catch (error) {
    if (res.headersSent) return next(error);
    if (error instanceof RequestError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`${label} error:`, error);
    return res.status(500).json({ success: false, message: 'Restaurant operation failed. Please try again.' });
  }
};

router.use(async (req, res, next) => {
  if (!req.session?.userId || !req.session.shopId) {
    return res.status(401).json({ success: false, message: 'Authentication and shop context are required.' });
  }

  try {
    const [users] = await pool.execute(
      `SELECT u.shop_id, u.home_branch_id, r.role_name
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?
       LIMIT 1`,
      [req.session.userId]
    );
    if (!users.length || !users[0].shop_id || users[0].shop_id !== req.session.shopId) {
      return res.status(403).json({ success: false, message: 'Your restaurant shop access could not be verified.' });
    }

    const user = users[0];
    const roleName = user.role_name || req.session.roleName || '';
    const canSeeAllBranches = roleName === 'Super Admin' ||
      await permissionHelper.hasPermission(req.session.userId, 'branches.all');
    let branchId = user.home_branch_id || null;

    if (!branchId && canSeeAllBranches) {
      const [branches] = await pool.execute(
        `SELECT id FROM branches
         WHERE shop_id = ? AND status = 'active'
         ORDER BY is_main DESC, created_at, id
         LIMIT 1`,
        [user.shop_id]
      );
      branchId = branches[0]?.id || null;
    }

    if (branchId) {
      const [branches] = await pool.execute(
        `SELECT id FROM branches
         WHERE id = ? AND shop_id = ? AND status = 'active'
         LIMIT 1`,
        [branchId, user.shop_id]
      );
      if (!branches.length) {
        return res.status(403).json({ success: false, message: 'Your assigned branch is unavailable.' });
      }
    } else {
      const [branches] = await pool.execute(
        'SELECT id FROM branches WHERE shop_id = ? LIMIT 1',
        [user.shop_id]
      );
      if (branches.length && canSeeAllBranches) {
        return res.status(403).json({ success: false, message: 'Set an active branch before using restaurant tools.' });
      }
      if (branches.length && !canSeeAllBranches) {
        return res.status(403).json({ success: false, message: 'Assign this user to an active branch before using restaurant tools.' });
      }
    }

    const [rows] = await pool.execute(
      `SELECT bt.slug
       FROM shops s
       JOIN business_types bt ON bt.id = s.business_type_id
       WHERE s.id = ?
       LIMIT 1`,
      [user.shop_id]
    );
    if (!rows.length || rows[0].slug !== 'restaurant') {
      return res.status(403).render('error', {
        title: 'Restaurant tools unavailable',
        message: 'Restaurant tools are only available to restaurant businesses.'
      });
    }
    req.session.shopId = user.shop_id;
    req.session.roleName = roleName;
    req.session.branchId = branchId;
    req.restaurantShopId = user.shop_id;
    req.restaurantBranchId = branchId;
    req.restaurantCanSeeAllBranches = canSeeAllBranches;
    next();
  } catch (error) {
    console.error('Restaurant business check error:', error);
    return res.status(503).render('error', {
      title: 'Restaurant tools unavailable',
      message: 'Business access could not be verified. Please try again.'
    });
  }
});

router.get('/', requirePermissionOrAdmin(['restaurant.orders.view', 'bills.view']), (req, res) => res.redirect('/restaurant/kitchen'));
router.get('/kitchen', requirePermissionOrAdmin(['restaurant.orders.view', 'bills.view']), (req, res) => {
  res.render('restaurant/kitchen', { title: 'Kitchen Orders', shop: res.locals.shop });
});
router.get('/tables', requirePermissionOrAdmin(['restaurant.orders.view', 'restaurant.tables.manage', 'bills.view', 'products.view']), (req, res) => {
  res.render('restaurant/tables', { title: 'Restaurant Tables', shop: res.locals.shop });
});

router.get('/api/pos-products', requirePermissionOrAdmin(['restaurant.orders.view', 'restaurant.orders.create', 'bills.view', 'bills.create']), handle('Restaurant POS products', async (req, res) => {
  const productBranch = branchScope(req, 'p');
  const materialBranch = branchScope(req, 'rm');
  const variantBranch = exactBranchScope(req, 'v');
  const addonBranch = exactBranchScope(req, 'a');
  const [products] = await pool.execute(
    `SELECT p.id, p.name, p.category, p.size, p.sku, p.barcode,
            COALESCE((
              SELECT i.selling_price FROM inventory i
              WHERE i.product_id = p.id AND i.shop_id = p.shop_id
                AND (i.branch_id = ? OR i.branch_id IS NULL)
              ORDER BY (i.branch_id <=> ?) DESC
              LIMIT 1
            ), 0) AS selling_price,
            (SELECT COUNT(*) FROM ingredients ing
             JOIN raw_materials rm ON rm.id = ing.raw_material_id AND rm.shop_id = ing.shop_id
             WHERE ing.main_product_id = p.id AND ing.shop_id = p.shop_id${materialBranch.sql}) AS ingredient_count,
            (SELECT COUNT(*) FROM ingredients ing
             JOIN raw_materials rm ON rm.id = ing.raw_material_id AND rm.shop_id = ing.shop_id
             WHERE ing.main_product_id = p.id AND ing.shop_id = p.shop_id
               AND (rm.is_active = 0 OR LOWER(TRIM(ing.unit)) <> LOWER(TRIM(rm.unit_of_measure)))${materialBranch.sql}) AS invalid_ingredient_count,
            (SELECT COUNT(*) FROM products v
             WHERE v.parent_product_id = p.id AND v.shop_id = p.shop_id
               AND v.option_type = 'variant' AND v.status = 'active'${variantBranch.sql}) AS variant_count,
            (SELECT MIN(iv.selling_price) FROM products v
             JOIN inventory iv ON iv.product_id = v.id AND iv.shop_id = v.shop_id
             WHERE v.parent_product_id = p.id AND v.shop_id = p.shop_id
               AND v.option_type = 'variant' AND v.status = 'active'${variantBranch.sql}) AS variant_min_price,
            (SELECT COUNT(*) FROM products a
             WHERE a.parent_product_id = p.id AND a.shop_id = p.shop_id
               AND a.option_type = 'addon' AND a.status = 'active'${addonBranch.sql}) AS addon_count
     FROM products p
     WHERE p.shop_id = ? AND p.status = 'active' AND p.parent_product_id IS NULL${productBranch.sql}
     ORDER BY p.name
     LIMIT 500`,
    [
      req.restaurantBranchId,
      req.restaurantBranchId,
      ...materialBranch.params,
      ...materialBranch.params,
      ...variantBranch.params,
      ...variantBranch.params,
      ...addonBranch.params,
      req.restaurantShopId,
      ...productBranch.params,
    ]
  );
  res.json({ success: true, products });
}));

router.get('/api/tables', requirePermissionOrAdmin(['restaurant.orders.view', 'restaurant.orders.create', 'restaurant.tables.manage', 'bills.view', 'bills.create']), handle('List restaurant tables', async (req, res) => {
  const tableBranch = branchScope(req, 't');
  const [tables] = await pool.execute(
    `SELECT t.id, t.name, t.seats, t.status,
            o.bill_number AS active_order_number
     FROM restaurant_tables t
     LEFT JOIN bills o
       ON o.restaurant_table_id = t.id AND o.shop_id = t.shop_id
      AND o.restaurant_status NOT IN ('completed', 'cancelled')
     WHERE t.shop_id = ? AND t.status <> 'inactive'${tableBranch.sql}
     ORDER BY t.name`,
    [req.restaurantShopId, ...tableBranch.params]
  );
  res.json({ success: true, tables });
}));

router.get('/api/products/:productId/modifiers', requirePermissionOrAdmin(['restaurant.menu.manage', 'products.view']), handle('Load restaurant product modifiers', async (req, res) => {
  const productBranch = branchScope(req, 'p');
  const [products] = await pool.execute(
    `SELECT p.id FROM products p
     WHERE p.id = ? AND p.shop_id = ? AND p.parent_product_id IS NULL${productBranch.sql}
     LIMIT 1`,
    [req.params.productId, req.restaurantShopId, ...productBranch.params]
  );
  if (!products.length) fail(404, 'Menu product not found.');

  const variantBranch = exactBranchScope(req, 'v');
  const addonBranch = exactBranchScope(req, 'a');
  const [variants] = await pool.execute(
    `SELECT v.id, v.size AS name, COALESCE(i.selling_price, 0) AS price
     FROM products v
     LEFT JOIN inventory i ON i.product_id = v.id AND i.shop_id = v.shop_id
     WHERE v.parent_product_id = ? AND v.shop_id = ? AND v.option_type = 'variant'
       AND v.status = 'active'${variantBranch.sql}
     ORDER BY v.size`,
    [req.params.productId, req.restaurantShopId, ...variantBranch.params]
  );
  const [addons] = await pool.execute(
    `SELECT a.id, a.size AS name, COALESCE(i.selling_price, 0) AS price
     FROM products a
     LEFT JOIN inventory i ON i.product_id = a.id AND i.shop_id = a.shop_id
     WHERE a.parent_product_id = ? AND a.shop_id = ? AND a.option_type = 'addon'
       AND a.status = 'active'${addonBranch.sql}
     ORDER BY a.size`,
    [req.params.productId, req.restaurantShopId, ...addonBranch.params]
  );

  const loadRecipes = async (options) => {
    if (!options.length) return new Map();
    const optionIds = options.map(option => option.id);
    const placeholders = optionIds.map(() => '?').join(', ');
    const recipeBranch = exactBranchScope(req, 'ri');
    const materialBranch = branchScope(req, 'rm');
    const [rows] = await pool.execute(
      `SELECT ri.main_product_id AS option_id, ri.raw_material_id, ri.quantity_required, ri.unit,
              rm.name AS raw_material_name, rm.is_active, rm.unit_of_measure
       FROM ingredients ri
       JOIN raw_materials rm ON rm.id = ri.raw_material_id AND rm.shop_id = ri.shop_id
       WHERE ri.shop_id = ? AND ri.main_product_id IN (${placeholders})${recipeBranch.sql}${materialBranch.sql}
       ORDER BY ri.main_product_id, rm.name`,
      [req.restaurantShopId, ...optionIds, ...recipeBranch.params, ...materialBranch.params]
    );
    const byOption = new Map();
    for (const row of rows) {
      if (!byOption.has(row.option_id)) byOption.set(row.option_id, []);
      byOption.get(row.option_id).push(row);
    }
    return byOption;
  };

  const variantRecipes = await loadRecipes(variants);
  const addonRecipes = await loadRecipes(addons);
  const decorate = (options, recipes, minimumPrice) => options.map((option) => {
    const ingredients = recipes.get(option.id) || [];
    return {
      ...option,
      ingredients,
      recipe_valid: Number(option.price) >= minimumPrice && ingredients.length > 0 && ingredients.every((ingredient) =>
        Number(ingredient.is_active) === 1 &&
        String(ingredient.unit || '').trim().toLowerCase() ===
          String(ingredient.unit_of_measure || '').trim().toLowerCase()
      ),
    };
  });
  const materialBranch = branchScope(req, 'rm');
  const [rawMaterials] = await pool.execute(
    `SELECT rm.id, rm.name, rm.sku, rm.unit_of_measure
     FROM raw_materials rm
     WHERE rm.shop_id = ? AND rm.is_active = 1${materialBranch.sql}
     ORDER BY rm.name`,
    [req.restaurantShopId, ...materialBranch.params]
  );

  res.json({
    success: true,
    variants: decorate(variants, variantRecipes, 0.01),
    addons: decorate(addons, addonRecipes, 0),
    rawMaterials,
  });
}));

router.put('/api/products/:productId/modifiers', requirePermissionOrAdmin(['restaurant.menu.manage', 'products.edit']), handle('Save restaurant product modifiers', async (req, res) => {
  const variants = normalizeModifiers(req.body.variants, 'Variants', 0.01);
  const addons = normalizeModifiers(req.body.addons, 'Add-ons', 0);
  const allIngredients = [...variants, ...addons].flatMap(option => option.ingredients);
  const materialIds = [...new Set(allIngredients.map(ingredient => ingredient.rawMaterialId))];
  const materialBranch = branchScope(req, 'rm');

  const saved = await withTransaction(async (connection) => {
    const productBranch = branchScope(req, 'p');
    const [products] = await connection.execute(
      `SELECT p.id, p.name, p.category, p.branch_id FROM products p
       WHERE p.id = ? AND p.shop_id = ? AND p.parent_product_id IS NULL${productBranch.sql}
       FOR UPDATE`,
      [req.params.productId, req.restaurantShopId, ...productBranch.params]
    );
    if (!products.length) fail(404, 'Menu product not found.');
    const parent = products[0];
    const optionBranchId = req.restaurantBranchId || parent.branch_id || null;
    const [existingOptions] = await connection.execute(
      `SELECT id, option_type FROM products
       WHERE parent_product_id = ? AND shop_id = ?
         AND ((branch_id = ?) OR (branch_id IS NULL AND ? IS NULL))
       FOR UPDATE`,
      [parent.id, req.restaurantShopId, optionBranchId, optionBranchId]
    );
    const existingById = new Map(existingOptions.map((option) => [option.id, option]));

    const materialsById = new Map();
    if (materialIds.length) {
      const placeholders = materialIds.map(() => '?').join(', ');
      const [materials] = await connection.execute(
        `SELECT rm.id, rm.unit_of_measure FROM raw_materials rm
         WHERE rm.shop_id = ? AND rm.is_active = 1 AND rm.id IN (${placeholders})${materialBranch.sql}
         FOR UPDATE`,
        [req.restaurantShopId, ...materialIds, ...materialBranch.params]
      );
      for (const material of materials) materialsById.set(material.id, material);
    }
    for (const ingredient of allIngredients) {
      const material = materialsById.get(ingredient.rawMaterialId);
      if (!material) fail(400, 'A modifier ingredient is unavailable in this shop or branch.');
      if (ingredient.unit.toLowerCase() !== String(material.unit_of_measure || '').trim().toLowerCase()) {
        fail(400, `Recipe unit must match the ingredient stock unit (${material.unit_of_measure}).`);
      }
    }

    const saveOptions = async (options, optionType) => {
      const retainedIds = new Set();
      for (const option of options) {
        let optionId = option.id;
        if (optionId) {
          const existing = existingById.get(optionId);
          if (!existing || existing.option_type !== optionType) fail(400, 'A menu option does not belong to this product or option type.');
          retainedIds.add(optionId);
          await connection.execute(
            `UPDATE products SET name = ?, size = ?, status = 'active', updated_at = NOW()
             WHERE id = ? AND shop_id = ?`,
            [parent.name, option.name, optionId, req.restaurantShopId]
          );
        } else {
          optionId = newId();
          await connection.execute(
            `INSERT INTO products
             (id, shop_id, branch_id, name, category, size, status, parent_product_id, option_type)
             VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
            [optionId, req.restaurantShopId, optionBranchId, parent.name, parent.category, option.name, parent.id, optionType]
          );
        }
        await connection.execute(
          `DELETE FROM ingredients WHERE shop_id = ? AND main_product_id = ?`,
          [req.restaurantShopId, optionId]
        );
        await connection.execute(
          `INSERT INTO inventory
           (id, shop_id, branch_id, product_id, current_quantity, avg_cost, selling_price)
           VALUES (?, ?, ?, ?, 0, 0, ?)
           ON DUPLICATE KEY UPDATE selling_price = VALUES(selling_price), updated_at = NOW()`,
          [newId(), req.restaurantShopId, optionBranchId, optionId, option.price]
        );
        for (const ingredient of option.ingredients) {
          await connection.execute(
            `INSERT INTO ingredients
             (id, shop_id, branch_id, main_product_id, raw_material_id, quantity_required, unit)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [newId(), req.restaurantShopId, optionBranchId, optionId, ingredient.rawMaterialId, ingredient.quantity, ingredient.unit]
          );
        }
      }
      for (const existing of existingOptions.filter((option) => option.option_type === optionType)) {
        if (!retainedIds.has(existing.id)) {
          await connection.execute(
            `UPDATE products SET status = 'inactive', updated_at = NOW()
             WHERE id = ? AND shop_id = ?`,
            [existing.id, req.restaurantShopId]
          );
        }
      }
    };
    await saveOptions(variants, 'variant');
    await saveOptions(addons, 'addon');
    return { variants: variants.length, addons: addons.length };
  });

  res.json({ success: true, ...saved });
}));

router.get('/api/kitchen', requirePermissionOrAdmin(['restaurant.orders.view', 'bills.view']), handle('List active kitchen orders', async (req, res) => {
  const orderBranch = branchScope(req, 'o');
  const [orders] = await pool.execute(
    `SELECT o.id, o.bill_number AS order_number,
            o.restaurant_order_type AS order_type,
            o.restaurant_status AS status,
            CASE WHEN o.due_amount <= 0 THEN 'paid'
                 WHEN o.paid_amount > 0 THEN 'partial' ELSE 'unpaid' END AS payment_status,
            o.customer_name, o.customer_phone, o.total_amount, o.paid_amount,
            o.created_at, o.notes, o.due_amount,
            t.name AS table_name
     FROM bills o
     LEFT JOIN restaurant_tables t ON t.id = o.restaurant_table_id AND t.shop_id = o.shop_id
     WHERE o.shop_id = ? AND o.restaurant_order_type IS NOT NULL
       AND o.restaurant_status NOT IN ('completed', 'cancelled')${orderBranch.sql}
     ORDER BY o.created_at ASC
     LIMIT 100`,
    [req.restaurantShopId, ...orderBranch.params]
  );
  const orderIds = orders.map(order => order.id);
  let items = [];
  if (orderIds.length) {
    const placeholders = orderIds.map(() => '?').join(', ');
    [items] = await pool.execute(
      `SELECT bi.id, bi.bill_id AS order_id, bi.product_id,
              COALESCE(bi.item_name, p.name) AS item_name,
              bi.variant_name, bi.quantity, bi.unit_price, bi.total_price,
              bi.addons, bi.item_notes AS notes, bi.kitchen_status
       FROM bill_items bi
       LEFT JOIN products p ON p.id = bi.product_id AND p.shop_id = bi.shop_id
       WHERE bi.shop_id = ? AND bi.bill_id IN (${placeholders})
       ORDER BY bi.created_at`,
      [req.restaurantShopId, ...orderIds]
    );
  }
  const itemsByOrder = new Map();
  for (const item of items) {
    if (!itemsByOrder.has(item.order_id)) itemsByOrder.set(item.order_id, []);
    itemsByOrder.get(item.order_id).push(item);
  }
  res.json({
    success: true,
    orders: orders.map(order => ({ ...order, items: itemsByOrder.get(order.id) || [] })),
  });
}));

router.get('/api/dashboard-summary', requirePermissionOrAdmin(['restaurant.orders.view', 'dashboard.view']), handle('Restaurant dashboard summary', async (req, res) => {
  const shopId = req.restaurantShopId;
  const orderBranch = branchScope(req, 'o', true);
  const tableBranch = branchScope(req, 't', true);

  const [[today]] = await pool.execute(
    `SELECT COALESCE(SUM(o.restaurant_status <> 'cancelled'), 0) AS order_count,
            COALESCE(SUM(CASE WHEN o.restaurant_status <> 'cancelled' THEN o.total_amount ELSE 0 END), 0) AS sales_total
     FROM bills o
     WHERE o.shop_id = ? AND o.restaurant_order_type IS NOT NULL
       AND DATE(o.created_at) = CURDATE()${orderBranch.sql}`,
    [shopId, ...orderBranch.params]
  );
  const [[active]] = await pool.execute(
    `SELECT COUNT(*) AS order_count
     FROM bills o
     WHERE o.shop_id = ? AND o.restaurant_order_type IS NOT NULL
       AND o.restaurant_status NOT IN ('completed', 'cancelled')${orderBranch.sql}`,
    [shopId, ...orderBranch.params]
  );
  const [activeOrders] = await pool.execute(
    `SELECT o.id, o.bill_number AS order_number,
            o.restaurant_order_type AS order_type, o.restaurant_status AS status,
            CASE WHEN o.due_amount <= 0 THEN 'paid'
                 WHEN o.paid_amount > 0 THEN 'partial' ELSE 'unpaid' END AS payment_status,
            o.total_amount, o.created_at, t.name AS table_name
     FROM bills o
     LEFT JOIN restaurant_tables t ON t.id = o.restaurant_table_id AND t.shop_id = o.shop_id
     WHERE o.shop_id = ? AND o.restaurant_order_type IS NOT NULL
       AND o.restaurant_status NOT IN ('completed', 'cancelled')${orderBranch.sql}
     ORDER BY o.created_at ASC
     LIMIT 5`,
    [shopId, ...orderBranch.params]
  );
  const [[tables]] = await pool.execute(
    `SELECT COUNT(*) AS total_tables,
            COALESCE(SUM(t.status = 'occupied'), 0) AS occupied_tables
     FROM restaurant_tables t
     WHERE t.shop_id = ? AND t.status <> 'inactive'${tableBranch.sql}`,
    [shopId, ...tableBranch.params]
  );
  res.json({
    success: true,
    today,
    activeOrderCount: Number(active.order_count || 0),
    activeOrders,
    tables,
  });
}));

router.get('/api/overview', requirePermissionOrAdmin(['restaurant.orders.view', 'products.view']), (_req, res) => {
  res.status(410).json({ success: false, message: 'Restaurant menus and recipes now use Products and Ingredients.' });
});

const retiredMenuApi = (_req, res) => res.status(410).json({
  success: false,
  message: 'Manage restaurant menu products, variants, add-ons, and recipes through Products and Ingredients. This legacy menu endpoint is retired.',
});

router.get('/api/recipes', requirePermissionOrAdmin(['restaurant.menu.manage', 'products.view', 'ingredients.view']), retiredMenuApi);
router.post('/api/categories', requirePermissionOrAdmin(['restaurant.menu.manage', 'products.edit']), retiredMenuApi);
router.patch('/api/menu-items/:id/availability', requirePermissionOrAdmin(['restaurant.menu.manage', 'products.edit']), retiredMenuApi);
router.post('/api/menu-items', requirePermissionOrAdmin(['restaurant.menu.manage', 'products.create']), retiredMenuApi);
router.post('/api/recipes', requirePermissionOrAdmin(['restaurant.menu.manage', 'products.edit', 'ingredients.edit']), retiredMenuApi);

router.patch('/api/tables/:id/status', requirePermissionOrAdmin(['restaurant.tables.manage', 'products.edit']), handle('Update restaurant table status', async (req, res) => {
  const status = req.body.status;
  if (!['available', 'reserved'].includes(status)) fail(400, 'Tables can only be set available or reserved here.');
  const tableBranch = branchScope(req, 't');
  await withTransaction(async (connection) => {
    const [tables] = await connection.execute(
      `SELECT t.id, t.status FROM restaurant_tables t
       WHERE t.id = ? AND t.shop_id = ?${tableBranch.sql}
       FOR UPDATE`,
      [req.params.id, req.restaurantShopId, ...tableBranch.params]
    );
    if (!tables.length) fail(404, 'Table not found.');
    if (tables[0].status === 'occupied') fail(409, 'An occupied table cannot be changed while an order is active.');
    await connection.execute(
      `UPDATE restaurant_tables SET status = ?, updated_at = NOW()
       WHERE id = ? AND shop_id = ?`,
      [status, req.params.id, req.restaurantShopId]
    );
  });
  res.json({ success: true });
}));

router.post('/api/tables', requirePermissionOrAdmin(['restaurant.tables.manage', 'products.edit']), handle('Create restaurant table', async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name || name.length > 80) fail(400, 'Enter a table name up to 80 characters.');
  const seats = numberValue(req.body.seats || 2, 'Seats', { min: 1, max: 40 });
  if (!Number.isInteger(seats)) fail(400, 'Seats must be a whole number.');
  const id = newId();
  await pool.execute(
    `INSERT INTO restaurant_tables (id, shop_id, branch_id, name, seats)
     VALUES (?, ?, ?, ?, ?)`,
    [id, req.restaurantShopId, req.restaurantBranchId, name, seats]
  );
  res.status(201).json({ success: true, table: { id, name, seats, status: 'available' } });
}));

router.post('/api/pos/orders', requirePermissionOrAdmin(['restaurant.orders.create', 'bills.create']), handle('Create restaurant POS order', async (req, res) => {
  const shopId = req.restaurantShopId;
  const orderType = req.body.order_type;
  const requestedItems = req.body.items;
  if (!allowedOrderTypes.has(orderType)) fail(400, 'Choose dine-in, takeout, or delivery.');
  if (!Array.isArray(requestedItems) || !requestedItems.length || requestedItems.length > 50) {
    fail(400, 'An order must include between 1 and 50 menu items.');
  }
  if (orderType === 'delivery' && !String(req.body.customer_phone || '').trim()) {
    fail(400, 'A phone number is required for delivery orders.');
  }

  const paymentMethod = String(req.body.payment_method || 'cash');
  if (!allowedPaymentMethods.has(paymentMethod)) fail(400, 'Choose a valid payment method.');
  const orderId = newId();
  const orderNumber = `R-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const createdOrder = await withTransaction(async (connection) => {
    let tableName = null;
    if (orderType === 'dine_in') {
      if (!req.body.table_id) fail(400, 'Choose a table for dine-in orders.');
      const tableBranch = branchScope(req, 't');
      const [tables] = await connection.execute(
        `SELECT id, name, status FROM restaurant_tables t
         WHERE t.id = ? AND t.shop_id = ?${tableBranch.sql}
         FOR UPDATE`,
        [req.body.table_id, shopId, ...tableBranch.params]
      );
      if (!tables.length || tables[0].status !== 'available') fail(409, 'That table is not available.');
      tableName = tables[0].name;
    }

    const productBranch = branchScope(req, 'p');
    const materialBranch = branchScope(req, 'rm');
    const normalizedItems = [];
    const ingredientTotals = new Map();
    let subtotal = 0;
    for (const requestedItem of requestedItems) {
      if (!requestedItem || typeof requestedItem !== 'object' || Array.isArray(requestedItem)) {
        fail(400, 'Each order item must be an object.');
      }
      const quantity = quantityValue(requestedItem.quantity, 'Item quantity', { min: 0.001, max: 999 });
      const [products] = await connection.execute(
        `SELECT p.id, p.name, p.size,
                COALESCE((
                  SELECT i.selling_price FROM inventory i
                  WHERE i.product_id = p.id AND i.shop_id = p.shop_id
                    AND (i.branch_id = ? OR i.branch_id IS NULL)
                  ORDER BY (i.branch_id <=> ?) DESC
                  LIMIT 1
                ), 0) AS selling_price
         FROM products p
         WHERE p.id = ? AND p.shop_id = ? AND p.status = 'active'
           AND p.parent_product_id IS NULL${productBranch.sql}
         FOR UPDATE`,
        [req.restaurantBranchId, req.restaurantBranchId, requestedItem.product_id, shopId, ...productBranch.params]
      );
      if (!products.length) fail(400, 'A menu item is no longer available.');
      const product = products[0];
      const variantBranch = exactBranchScope(req, 'v');
      const [availableVariants] = await connection.execute(
        `SELECT v.id, v.size AS name, COALESCE(i.selling_price, 0) AS price
         FROM products v
         LEFT JOIN inventory i ON i.product_id = v.id AND i.shop_id = v.shop_id
         WHERE v.parent_product_id = ? AND v.shop_id = ? AND v.option_type = 'variant'
           AND v.status = 'active'${variantBranch.sql}
         FOR UPDATE`,
        [product.id, shopId, ...variantBranch.params]
      );
      let selectedVariant = null;
      if (availableVariants.length) {
        selectedVariant = availableVariants.find(option => option.id === requestedItem.variant_id);
        if (!selectedVariant) fail(400, `Choose a valid size or variant for ${product.name}.`);
      } else if (requestedItem.variant_id) {
        fail(400, `The selected variant for ${product.name} is no longer available.`);
      }

      const basePrice = selectedVariant ? Number(selectedVariant.price) : Number(product.selling_price);
      if (!Number.isFinite(basePrice) || basePrice <= 0) {
        fail(409, selectedVariant
          ? `Set a valid price for ${selectedVariant.name} in Products.`
          : `Set a selling price for ${product.name} in Products.`);
      }

      const loadRecipe = async (ownerId, multiplier, itemLabel, recipeBranch) => {
        const [recipes] = await connection.execute(
          `SELECT ri.raw_material_id, ri.quantity_required, ri.unit,
                  rm.name AS material_name, rm.current_stock, rm.cost_price,
                  rm.unit_of_measure, rm.is_active
           FROM ingredients ri
           JOIN raw_materials rm ON rm.id = ri.raw_material_id AND rm.shop_id = ri.shop_id
           WHERE ri.shop_id = ? AND ri.main_product_id = ?${recipeBranch.sql}${materialBranch.sql}
           FOR UPDATE`,
          [shopId, ownerId, ...recipeBranch.params, ...materialBranch.params]
        );
        if (!recipes.length) fail(409, `Add a complete ingredient recipe for ${itemLabel} before selling it.`);
        for (const recipe of recipes) {
          if (Number(recipe.is_active) !== 1) {
            fail(409, `${recipe.material_name} is inactive. Update the recipe or reactivate the ingredient before selling ${itemLabel}.`);
          }
          if (String(recipe.unit || '').trim().toLowerCase() !== String(recipe.unit_of_measure || '').trim().toLowerCase()) {
            fail(409, `The recipe unit for ${recipe.material_name} does not match its stock unit. Correct the recipe before selling ${itemLabel}.`);
          }
          const amount = Math.round(Number(recipe.quantity_required) * multiplier * 1000) / 1000;
          if (!Number.isFinite(amount) || amount <= 0) fail(409, `The recipe for ${itemLabel} has an invalid ingredient quantity.`);
          const previous = ingredientTotals.get(recipe.raw_material_id);
          ingredientTotals.set(recipe.raw_material_id, {
            amount: (previous?.amount || 0) + amount,
            unit: recipe.unit,
            name: recipe.material_name,
            cost: Number(recipe.cost_price) || 0,
            available: Number(recipe.current_stock) || 0,
          });
        }
      };

      if (selectedVariant) {
        await loadRecipe(
          selectedVariant.id,
          quantity,
          `${product.name} (${selectedVariant.name})`,
          exactBranchScope(req, 'ri')
        );
      } else {
        await loadRecipe(product.id, quantity, product.name, branchScope(req, 'ri'));
      }

      const requestedAddons = requestedItem.addons === undefined ? [] : requestedItem.addons;
      if (!Array.isArray(requestedAddons) || requestedAddons.length > 20) {
        fail(400, 'Each order item can include up to 20 add-ons.');
      }
      const addonBranch = exactBranchScope(req, 'a');
      const addonSeen = new Set();
      const addonSnapshots = [];
      let addonPrice = 0;
      for (const requestedAddon of requestedAddons) {
        if (!requestedAddon || typeof requestedAddon !== 'object' || Array.isArray(requestedAddon)) {
          fail(400, 'Each add-on needs a valid option and quantity.');
        }
        const addonId = String(requestedAddon.addon_id || '');
        if (!addonId || addonSeen.has(addonId)) fail(400, 'Each add-on can only be selected once per order item.');
        addonSeen.add(addonId);
        const addonQuantity = numberValue(requestedAddon.quantity ?? 1, 'Add-on quantity', { min: 1, max: 99 });
        if (!Number.isInteger(addonQuantity)) fail(400, 'Add-on quantity must be a whole number.');
        const [addons] = await connection.execute(
          `SELECT a.id, a.size AS name, COALESCE(i.selling_price, 0) AS price
           FROM products a
           LEFT JOIN inventory i ON i.product_id = a.id AND i.shop_id = a.shop_id
           WHERE a.id = ? AND a.parent_product_id = ? AND a.shop_id = ?
             AND a.option_type = 'addon' AND a.status = 'active'${addonBranch.sql}
           FOR UPDATE`,
          [addonId, product.id, shopId, ...addonBranch.params]
        );
        if (!addons.length) fail(400, `An add-on for ${product.name} is no longer available.`);
        const addon = addons[0];
        const addonUnitPrice = Number(addon.price);
        if (!Number.isFinite(addonUnitPrice) || addonUnitPrice < 0) fail(409, `The price for ${addon.name} is invalid.`);
        await loadRecipe(
          addon.id,
          quantity * addonQuantity,
          addon.name,
          exactBranchScope(req, 'ri')
        );
        const addonTotal = roundMoney(addonUnitPrice * addonQuantity);
        addonPrice = roundMoney(addonPrice + addonTotal);
        addonSnapshots.push({
          id: addon.id,
          name: addon.name,
          quantity: addonQuantity,
          unit_price: roundMoney(addonUnitPrice),
          total_price: addonTotal,
        });
      }

      const unitPrice = roundMoney(basePrice + addonPrice);
      const itemTotal = roundMoney(unitPrice * quantity);
      subtotal = roundMoney(subtotal + itemTotal);
      normalizedItems.push({
        productId: selectedVariant?.id || product.id,
        name: product.name,
        variantId: selectedVariant?.id || null,
        variantName: selectedVariant?.name || product.size || null,
        addons: addonSnapshots,
        quantity,
        unitPrice,
        itemTotal,
        notes: String(requestedItem.notes || '').trim().slice(0, 255) || null,
      });
    }

    const paidAmount = roundMoney(numberValue(req.body.paid_amount || 0, 'Paid amount'));
    if (paidAmount > subtotal) fail(400, 'Paid amount cannot exceed the order total.');
    const paymentStatus = paidAmount >= subtotal ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';

    await connection.execute(
      `INSERT INTO bills
       (id, shop_id, branch_id, bill_number, customer_name, customer_phone,
        subtotal, discount, tax, total_amount, paid_amount, due_amount, change_amount,
        payment_method, notes, created_by, restaurant_order_type, restaurant_status,
        restaurant_table_id, restaurant_service_charge, restaurant_tip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 0, ?, ?, ?, ?, 'new', ?, 0, 0, NOW())`,
      [
        orderId,
        shopId,
        req.restaurantBranchId,
        orderNumber,
        String(req.body.customer_name || '').trim() || null,
        String(req.body.customer_phone || '').trim() || null,
        subtotal,
        subtotal,
        paidAmount,
        roundMoney(subtotal - paidAmount),
        paymentMethod,
        String(req.body.notes || '').trim() || null,
        req.session.userId,
        orderType,
        orderType === 'dine_in' ? req.body.table_id : null,
      ]
    );

    for (const item of normalizedItems) {
      await connection.execute(
        `INSERT INTO bill_items
         (id, shop_id, branch_id, bill_id, product_id, quantity, unit_price, total_price,
          type, item_name, variant_name, addons, item_notes, kitchen_status, sold_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sale', ?, ?, ?, ?, 'queued', ?, NOW())`,
        [
          newId(), shopId, req.restaurantBranchId, orderId, item.productId, item.quantity,
          item.unitPrice, item.itemTotal, item.name, item.variantName,
          JSON.stringify(item.addons), item.notes, req.session.userId,
        ]
      );
    }

    for (const [rawMaterialId, ingredient] of ingredientTotals) {
      if (ingredient.available < ingredient.amount) {
        fail(409, `Not enough ${ingredient.name} in stock (${ingredient.available} ${ingredient.unit} available).`);
      }
      const [result] = await connection.execute(
        `UPDATE raw_materials
         SET current_stock = current_stock - ?
         WHERE id = ? AND shop_id = ? AND current_stock >= ?`,
        [ingredient.amount, rawMaterialId, shopId, ingredient.amount]
      );
      if (!result.affectedRows) fail(409, `${ingredient.name} stock changed. Refresh and retry.`);
      await connection.execute(
        `INSERT INTO raw_material_stock_movements
         (id, shop_id, branch_id, raw_material_id, movement_type, quantity, unit_cost,
          total_cost, reference_type, reference_id, notes, movement_date, created_by)
         VALUES (?, ?, ?, ?, 'out', ?, ?, ?, 'production', ?, ?, CURDATE(), ?)`,
        [
          newId(), shopId, req.restaurantBranchId, rawMaterialId,
          ingredient.amount, ingredient.cost, roundMoney(ingredient.amount * ingredient.cost),
          orderId, `Restaurant POS order ${orderNumber}`, req.session.userId,
        ]
      );
    }

    if (orderType === 'dine_in') {
      await connection.execute(
        `UPDATE restaurant_tables SET status = 'occupied' WHERE id = ? AND shop_id = ?`,
        [req.body.table_id, shopId]
      );
    }

    const [shopRows] = await connection.execute('SELECT currency FROM shops WHERE id = ?', [shopId]);
    return {
      id: orderId,
      order_number: orderNumber,
      order_type: orderType,
      table_name: tableName,
      subtotal,
      paid_amount: paidAmount,
      due_amount: roundMoney(subtotal - paidAmount),
      payment_status: paymentStatus,
      currency: shopRows[0]?.currency || 'PKR',
    };
  });

  res.status(201).json({ success: true, order: createdOrder });
}));

router.post('/api/orders', handle('Reject retired restaurant order API', async (req, res) => {
  fail(410, 'This legacy ordering endpoint is retired. Use the restaurant POS.');
}));

const restoreOrderIngredients = async (connection, order, cancelledBy) => {
  const [movements] = await connection.execute(
    `SELECT id, raw_material_id, quantity, unit_cost
     FROM raw_material_stock_movements
     WHERE shop_id = ? AND reference_type = 'production'
       AND reference_id = ? AND movement_type = 'out'
     FOR UPDATE`,
    [order.shop_id, order.id]
  );
  for (const movement of movements) {
    const quantity = Number(movement.quantity);
    const unitCost = Number(movement.unit_cost) || 0;
    await connection.execute(
      `UPDATE raw_materials SET current_stock = current_stock + ?
       WHERE id = ? AND shop_id = ?`,
      [quantity, movement.raw_material_id, order.shop_id]
    );
    await connection.execute(
      `INSERT INTO raw_material_stock_movements
       (id, shop_id, branch_id, raw_material_id, movement_type, quantity, unit_cost, total_cost,
        reference_type, reference_id, notes, movement_date, created_by)
       VALUES (?, ?, ?, ?, 'in', ?, ?, ?, 'production', ?, ?, CURDATE(), ?)`,
      [
        newId(),
        order.shop_id,
        order.branch_id,
        movement.raw_material_id,
        quantity,
        unitCost,
        roundMoney(quantity * unitCost),
        order.id,
        `Cancelled restaurant bill ${order.bill_number}`,
        cancelledBy,
      ]
    );
  }
};

router.patch('/api/orders/:id/status', requirePermissionOrAdmin(['restaurant.kitchen.manage', 'bills.edit']), handle('Update restaurant kitchen order', async (req, res) => {
  const nextStatus = req.body.status;
  const transitions = {
    new: ['preparing', 'cancelled'],
    preparing: ['ready'],
    ready: ['served'],
    served: [],
  };
  if (!['preparing', 'ready', 'served', 'cancelled'].includes(nextStatus)) {
    fail(400, 'Choose a valid kitchen status.');
  }
  const orderBranch = branchScope(req, 'o');
  const updated = await withTransaction(async (connection) => {
    const [orders] = await connection.execute(
      `SELECT o.* FROM bills o
       WHERE o.id = ? AND o.shop_id = ? AND o.restaurant_order_type IS NOT NULL${orderBranch.sql}
       FOR UPDATE`,
      [req.params.id, req.restaurantShopId, ...orderBranch.params]
    );
    if (!orders.length) fail(404, 'Order not found.');
    const order = orders[0];
    if (nextStatus === 'cancelled' && Number(order.paid_amount) > 0) {
      fail(409, 'An order with payments cannot be cancelled here. Use the refund workflow instead.');
    }
    if (nextStatus === 'cancelled' && order.restaurant_status !== 'new') {
      fail(409, 'An order can only be cancelled before kitchen preparation starts. Record prepared food as waste instead of returning ingredients to stock.');
    }
    if (!transitions[order.restaurant_status]?.includes(nextStatus)) {
      fail(409, `Order cannot move from ${order.restaurant_status} to ${nextStatus}.`);
    }

    if (nextStatus === 'cancelled') {
      await restoreOrderIngredients(connection, order, req.session.userId);
      if (order.restaurant_table_id) {
        await connection.execute(
          `UPDATE restaurant_tables SET status = 'available' WHERE id = ? AND shop_id = ?`,
          [order.restaurant_table_id, order.shop_id]
        );
      }
    }

    const finalStatus = nextStatus === 'served' && Number(order.due_amount) <= 0
      ? 'completed'
      : nextStatus;
    await connection.execute(
      `UPDATE bills SET restaurant_status = ?
       WHERE id = ? AND shop_id = ?`,
      [finalStatus, order.id, order.shop_id]
    );
    await connection.execute(
      `UPDATE bill_items SET kitchen_status = ?
       WHERE bill_id = ? AND shop_id = ?`,
      [nextStatus, order.id, order.shop_id]
    );
    if (finalStatus === 'completed' && order.restaurant_table_id) {
      await connection.execute(
        `UPDATE restaurant_tables SET status = 'available' WHERE id = ? AND shop_id = ?`,
        [order.restaurant_table_id, order.shop_id]
      );
    }
    return { id: order.id, status: finalStatus, order_number: order.bill_number };
  });

  res.json({ success: true, order: updated });
}));

router.post('/api/orders/:id/payments', requirePermissionOrAdmin(['restaurant.payments.manage', 'bills.create']), handle('Record restaurant bill payment', async (req, res) => {
  const payments = req.body.payments;
  if (!Array.isArray(payments) || payments.length !== 1) {
    fail(400, 'Use one payment method per payment entry, as supported by the existing Bills record.');
  }
  const payment = payments[0];
  if (!payment || typeof payment !== 'object' || Array.isArray(payment)) fail(400, 'Each payment must include a method and amount.');
  if (!allowedPaymentMethods.has(payment.method)) fail(400, 'Choose a valid payment method.');
  const paymentAmount = roundMoney(numberValue(payment.amount, 'Payment amount', { min: 0.01 }));
  const orderBranch = branchScope(req, 'b');

  const result = await withTransaction(async (connection) => {
    const [bills] = await connection.execute(
      `SELECT b.* FROM bills b
       WHERE b.id = ? AND b.shop_id = ? AND b.restaurant_order_type IS NOT NULL${orderBranch.sql}
       FOR UPDATE`,
      [req.params.id, req.restaurantShopId, ...orderBranch.params]
    );
    if (!bills.length) fail(404, 'Restaurant bill not found.');
    const bill = bills[0];
    if (['cancelled', 'completed'].includes(bill.restaurant_status)) fail(409, 'This order is already closed.');

    const alreadyPaid = Number(bill.paid_amount) || 0;
    if (alreadyPaid > 0 && bill.payment_method && bill.payment_method !== payment.method) {
      fail(409, `This bill is already using ${bill.payment_method}; existing Bills records do not support split tender.`);
    }
    const serviceCharge = alreadyPaid === 0
      ? roundMoney(numberValue(req.body.service_charge || 0, 'Service charge'))
      : Number(bill.restaurant_service_charge) || 0;
    const tip = alreadyPaid === 0
      ? roundMoney(numberValue(req.body.tip || 0, 'Tip'))
      : Number(bill.restaurant_tip) || 0;
    const total = roundMoney(Number(bill.subtotal) - Number(bill.discount || 0) + Number(bill.tax || 0) + serviceCharge + tip);
    const due = roundMoney(total - alreadyPaid);
    if (paymentAmount > due) fail(400, `Payment exceeds the remaining balance of ${due.toFixed(2)}.`);

    const paid = roundMoney(alreadyPaid + paymentAmount);
    const balance = roundMoney(total - paid);
    const finalStatus = balance <= 0 && bill.restaurant_status === 'served' ? 'completed' : bill.restaurant_status;
    await connection.execute(
      `UPDATE bills
       SET paid_amount = ?, due_amount = ?, payment_method = ?,
           restaurant_service_charge = ?, restaurant_tip = ?, total_amount = ?,
           restaurant_status = ?
       WHERE id = ? AND shop_id = ?`,
      [paid, balance, payment.method, serviceCharge, tip, total, finalStatus, bill.id, bill.shop_id]
    );
    if (finalStatus === 'completed' && bill.restaurant_table_id) {
      await connection.execute(
        `UPDATE restaurant_tables SET status = 'available' WHERE id = ? AND shop_id = ?`,
        [bill.restaurant_table_id, bill.shop_id]
      );
    }
    return {
      order_id: bill.id,
      payment_status: balance <= 0 ? 'paid' : 'partial',
      total,
      paid,
      due: balance,
    };
  });

  res.json({ success: true, payment: result });
}));

router.post('/api/shifts/open', requirePermissionOrAdmin(['restaurant.shifts.manage', 'cash.submit']), (_req, res) => {
  res.status(410).json({ success: false, message: 'Use the existing Cash Submission workflow to reconcile cashier takings.' });
});
router.post('/api/shifts/close', requirePermissionOrAdmin(['restaurant.shifts.manage', 'cash.submit']), (_req, res) => {
  res.status(410).json({ success: false, message: 'Use the existing Cash Submission workflow to reconcile cashier takings.' });
});

router.get('/api/reports/daily', requirePermissionOrAdmin(['restaurant.reports.view', 'reports.sales']), handle('Restaurant daily report', async (req, res) => {
  const orderBranch = branchScope(req, 'o', true);
  const [summary] = await pool.execute(
    `SELECT COUNT(*) AS order_count,
            COALESCE(SUM(CASE WHEN restaurant_status <> 'cancelled' THEN subtotal ELSE 0 END), 0) AS subtotal,
            COALESCE(SUM(CASE WHEN restaurant_status <> 'cancelled' THEN restaurant_service_charge ELSE 0 END), 0) AS service_charges,
            COALESCE(SUM(CASE WHEN restaurant_status <> 'cancelled' THEN restaurant_tip ELSE 0 END), 0) AS tips
     FROM bills o
     WHERE o.shop_id = ? AND restaurant_order_type IS NOT NULL
       AND DATE(o.created_at) = CURDATE()${orderBranch.sql}`,
    [req.restaurantShopId, ...orderBranch.params]
  );
  const [paymentBreakdown] = await pool.execute(
    `SELECT payment_method, COALESCE(SUM(paid_amount), 0) AS amount
     FROM bills o
     WHERE o.shop_id = ? AND restaurant_order_type IS NOT NULL
       AND DATE(o.created_at) = CURDATE()${orderBranch.sql}
     GROUP BY payment_method
     ORDER BY amount DESC`,
    [req.restaurantShopId, ...orderBranch.params]
  );
  const [popularItems] = await pool.execute(
    `SELECT COALESCE(bi.item_name, p.name) AS item_name,
            SUM(bi.quantity) AS quantity, SUM(bi.total_price) AS sales
     FROM bill_items bi
     JOIN bills o ON o.id = bi.bill_id AND o.shop_id = bi.shop_id
     LEFT JOIN products p ON p.id = bi.product_id AND p.shop_id = bi.shop_id
     WHERE bi.shop_id = ? AND o.restaurant_order_type IS NOT NULL
       AND DATE(o.created_at) = CURDATE() AND o.restaurant_status <> 'cancelled'${orderBranch.sql}
     GROUP BY COALESCE(bi.item_name, p.name)
     ORDER BY quantity DESC
     LIMIT 10`,
    [req.restaurantShopId, ...orderBranch.params]
  );
  res.json({ success: true, summary: summary[0], paymentBreakdown, popularItems });
}));

module.exports = router;
