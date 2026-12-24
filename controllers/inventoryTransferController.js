const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

const router = express.Router();
const stockTransferPermission = requirePermissionOrAdmin(['inventory.stock_in', 'raw_materials.stock']);
const isSuperAdmin = (req) => req.session.roleName === 'Super Admin';
const newId = () => crypto.randomUUID();

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  throw error;
};

const getContext = async (req, res, next) => {
  if (!req.session?.userId) return res.status(401).json({ success: false, message: 'Not authenticated.' });

  try {
    const [users] = await pool.execute(
      `SELECT u.shop_id, u.home_branch_id, r.role_name
       FROM users u LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?`,
      [req.session.userId]
    );
    if (!users.length || !users[0].shop_id) {
      return res.status(403).json({ success: false, message: 'Shop not found.' });
    }

    req.shopId = users[0].shop_id;
    req.roleName = users[0].role_name || req.session.roleName || '';
    req.session.roleName = req.roleName;
    req.branchId = req.roleName === 'Super Admin' ? null : users[0].home_branch_id || null;

    const [shops] = await pool.execute(
      `SELECT s.name, s.currency, s.primary_color, s.secondary_color, bt.slug AS business_type_slug
       FROM shops s LEFT JOIN business_types bt ON bt.id = s.business_type_id
       WHERE s.id = ?`,
      [req.shopId]
    );
    if (!shops.length) return res.status(403).json({ success: false, message: 'Shop not found.' });

    req.businessTypeSlug = shops[0].business_type_slug;
    req.shop = {
      id: req.shopId,
      name: shops[0].name || 'Manage Hub',
      currency: shops[0].currency || 'PKR',
      primary_color: shops[0].primary_color || '#007bff',
      secondary_color: shops[0].secondary_color || '#6c757d',
      business_type_slug: req.businessTypeSlug,
    };
    next();
  } catch (error) {
    console.error('Inventory transfer context error:', error);
    res.status(500).json({ success: false, message: 'Could not load inventory transfer context.' });
  }
};

const getAccessibleBranches = async (req) => {
  if (isSuperAdmin(req)) {
    const [branches] = await pool.execute(
      `SELECT id, name FROM branches
       WHERE shop_id = ? AND status = 'active'
       ORDER BY name`,
      [req.shopId]
    );
    return branches;
  }

  const [branches] = await pool.execute(
    `SELECT b.id, b.name
     FROM branches b
     JOIN branch_has_users bu ON bu.branch_id = b.id AND bu.user_id = ?
     WHERE b.shop_id = ? AND b.status = 'active'
     ORDER BY b.name`,
    [req.session.userId, req.shopId]
  );
  return branches;
};

const handle = (operation) => async (req, res) => {
  try {
    await operation(req, res);
  } catch (error) {
    console.error('Inventory transfer operation failed:', error);
    res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Inventory transfer failed. Please try again.',
    });
  }
};

router.use(getContext);

router.get('/', stockTransferPermission, handle(async (req, res) => {
  const branches = await getAccessibleBranches(req);
  if (!branches.length) fail(403, 'No active branches are assigned to your account.');
  res.render('inventory/transfers', {
    title: 'Stock Transfers',
    shop: req.shop,
    branches,
    sourceBranchId: req.branchId || (branches.length === 1 ? branches[0].id : null),
    selectSourceBranch: isSuperAdmin(req) || !req.branchId,
    isRestaurant: req.businessTypeSlug === 'restaurant',
  });
}));

router.get('/api/items', stockTransferPermission, handle(async (req, res) => {
  const branchId = String(req.query.branch_id || '');
  const type = String(req.query.type || '');
  const branches = await getAccessibleBranches(req);
  if (!branches.some((branch) => branch.id === branchId)) fail(403, 'You cannot access that branch.');
  if (!isSuperAdmin(req) && req.branchId && branchId !== req.branchId) {
    fail(403, 'You can only transfer stock from your assigned branch.');
  }

  if (type === 'product') {
    if (req.businessTypeSlug === 'restaurant') fail(400, 'Restaurant menu items do not use finished-product stock.');
    const [items] = await pool.execute(
      `SELECT p.id, p.name, p.sku, p.size, i.current_quantity AS available, 'unit' AS unit
       FROM products p
       JOIN inventory i ON i.product_id = p.id AND i.shop_id = p.shop_id AND i.branch_id = ?
       WHERE p.shop_id = ? AND p.branch_id = ? AND p.status = 'active'
         AND i.current_quantity > 0
       ORDER BY p.name
       LIMIT 500`,
      [branchId, req.shopId, branchId]
    );
    return res.json({ success: true, items });
  }

  if (type === 'raw_material') {
    const [items] = await pool.execute(
      `SELECT id, name, sku, current_stock AS available, unit_of_measure AS unit
       FROM raw_materials
       WHERE shop_id = ? AND branch_id = ? AND is_active = 1 AND current_stock > 0
       ORDER BY name
       LIMIT 500`,
      [req.shopId, branchId]
    );
    return res.json({ success: true, items });
  }

  fail(400, 'Choose products or raw materials.');
}));

router.get('/api/transfers', stockTransferPermission, handle(async (req, res) => {
  const branches = await getAccessibleBranches(req);
  const branchIds = branches.map((branch) => branch.id);
  if (!branchIds.length) return res.json({ success: true, transfers: [] });
  const placeholders = branchIds.map(() => '?').join(', ');
  const [transfers] = await pool.execute(
    `SELECT t.id, t.transfer_number, t.created_at,
            sb.name AS source_branch, db.name AS destination_branch,
            u.username AS created_by,
            COUNT(ti.id) AS item_count
     FROM inventory_transfers t
     JOIN branches sb ON sb.id = t.source_branch_id
     JOIN branches db ON db.id = t.destination_branch_id
     LEFT JOIN users u ON u.id = t.created_by
     LEFT JOIN inventory_transfer_items ti ON ti.transfer_id = t.id AND ti.shop_id = t.shop_id
     WHERE t.shop_id = ?
       AND (t.source_branch_id IN (${placeholders}) OR t.destination_branch_id IN (${placeholders}))
     GROUP BY t.id, t.transfer_number, t.created_at, sb.name, db.name, u.username
     ORDER BY t.created_at DESC
     LIMIT 100`,
    [req.shopId, ...branchIds, ...branchIds]
  );
  res.json({ success: true, transfers });
}));

router.get('/api/transfers/:id', stockTransferPermission, handle(async (req, res) => {
  const branches = await getAccessibleBranches(req);
  const [transfers] = await pool.execute(
    `SELECT id, source_branch_id, destination_branch_id, transfer_number
     FROM inventory_transfers
     WHERE id = ? AND shop_id = ?`,
    [req.params.id, req.shopId]
  );
  if (!transfers.length) fail(404, 'Transfer not found.');
  const transfer = transfers[0];
  if (!branches.some((branch) => branch.id === transfer.source_branch_id)
      || !branches.some((branch) => branch.id === transfer.destination_branch_id)) {
    fail(403, 'You cannot view that transfer.');
  }
  const [items] = await pool.execute(
    `SELECT item_type, item_name, quantity, unit
     FROM inventory_transfer_items
     WHERE shop_id = ? AND transfer_id = ?
     ORDER BY created_at, id`,
    [req.shopId, transfer.id]
  );
  res.json({ success: true, items });
}));

router.post('/api/transfers', stockTransferPermission, handle(async (req, res) => {
  const sourceBranchId = String(req.body.source_branch_id || '');
  const destinationBranchId = String(req.body.destination_branch_id || '');
  const items = req.body.items;
  if (!sourceBranchId || !destinationBranchId || sourceBranchId === destinationBranchId) {
    fail(400, 'Choose two different branches.');
  }
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) {
    fail(400, 'A transfer must include between 1 and 50 items.');
  }

  const branches = await getAccessibleBranches(req);
  if (!branches.some((branch) => branch.id === sourceBranchId)
      || !branches.some((branch) => branch.id === destinationBranchId)) {
    fail(403, 'You cannot access one of the selected branches.');
  }
  if (!isSuperAdmin(req) && req.branchId && sourceBranchId !== req.branchId) {
    fail(403, 'You can only transfer stock from your assigned branch.');
  }

  const seenItems = new Set();
  const normalizedItems = items.map((item) => {
    if (!item || !['product', 'raw_material'].includes(item.type) || !item.item_id) {
      fail(400, 'Each transfer item must identify a product or raw material.');
    }
    if (item.type === 'product' && req.businessTypeSlug === 'restaurant') {
      fail(400, 'Restaurant menu items do not use finished-product stock.');
    }
    const key = `${item.type}:${item.item_id}`;
    if (seenItems.has(key)) fail(400, 'Remove duplicate items from the transfer.');
    seenItems.add(key);
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 999999) {
      fail(400, 'Transfer quantities must be positive and no greater than 999999.');
    }
    const roundedQuantity = Math.round(quantity * 1000) / 1000;
    if (roundedQuantity < 0.001) fail(400, 'Transfer quantities must be at least 0.001.');
    return { type: item.type, itemId: String(item.item_id), quantity: roundedQuantity };
  });

  const transferId = newId();
  const transferNumber = `T-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [branchRows] = await connection.execute(
      `SELECT id FROM branches
       WHERE shop_id = ? AND status = 'active' AND id IN (?, ?)
       FOR UPDATE`,
      [req.shopId, sourceBranchId, destinationBranchId]
    );
    if (branchRows.length !== 2) fail(404, 'One of the selected branches is no longer active.');

    await connection.execute(
      `INSERT INTO inventory_transfers
       (id, shop_id, source_branch_id, destination_branch_id, transfer_number, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [transferId, req.shopId, sourceBranchId, destinationBranchId, transferNumber, req.session.userId]
    );

    for (const item of normalizedItems) {
      if (item.type === 'product') {
        const [products] = await connection.execute(
          `SELECT p.id, p.name, p.brand, p.category, p.size, p.sku, p.barcode, p.status,
                  i.id AS inventory_id, i.current_quantity, i.avg_cost, i.selling_price
           FROM products p
           JOIN inventory i ON i.product_id = p.id AND i.shop_id = p.shop_id
             AND i.branch_id = ?
           WHERE p.id = ? AND p.shop_id = ? AND p.branch_id = ? AND p.status = 'active'
           FOR UPDATE`,
          [sourceBranchId, item.itemId, req.shopId, sourceBranchId]
        );
        if (!products.length) fail(404, 'A source product is unavailable in the selected branch.');
        const source = products[0];
        if (Number(source.current_quantity) < item.quantity) {
          fail(409, `Not enough ${source.name} in stock (${source.current_quantity} available).`);
        }

        const [destinationProducts] = await connection.execute(
          `SELECT id, status FROM products
           WHERE shop_id = ? AND branch_id = ? AND transferred_from_id = ?
           FOR UPDATE`,
          [req.shopId, destinationBranchId, source.id]
        );
        if (destinationProducts[0] && destinationProducts[0].status !== 'active') {
          fail(409, `${source.name} is inactive in the destination branch.`);
        }
        let destinationProductId;
        if (destinationProducts.length) {
          destinationProductId = destinationProducts[0].id;
        } else {
          destinationProductId = newId();
          await connection.execute(
            `INSERT INTO products
             (id, shop_id, branch_id, transferred_from_id, name, brand, category, size, sku, barcode, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              destinationProductId, req.shopId, destinationBranchId, source.id,
              source.name, source.brand, source.category, source.size, source.sku, source.barcode, source.status,
            ]
          );
          await connection.execute(
            `INSERT INTO inventory
             (id, shop_id, branch_id, product_id, current_quantity, avg_cost, selling_price)
             VALUES (?, ?, ?, ?, 0, ?, ?)`,
            [newId(), req.shopId, destinationBranchId, destinationProductId, source.avg_cost, source.selling_price]
          );
        }

        const [destinationInventory] = await connection.execute(
          `SELECT id FROM inventory
           WHERE shop_id = ? AND product_id = ? AND branch_id = ?
           FOR UPDATE`,
          [req.shopId, destinationProductId, destinationBranchId]
        );
        if (!destinationInventory.length) fail(500, `Destination stock record missing for ${source.name}.`);
        const [sourceUpdate] = await connection.execute(
          `UPDATE inventory SET current_quantity = current_quantity - ?
           WHERE id = ? AND current_quantity >= ?`,
          [item.quantity, source.inventory_id, item.quantity]
        );
        if (!sourceUpdate.affectedRows) fail(409, `${source.name} stock changed. Refresh and retry.`);
        const [destinationUpdate] = await connection.execute(
          `UPDATE inventory SET current_quantity = current_quantity + ? WHERE id = ?`,
          [item.quantity, destinationInventory[0].id]
        );
        if (!destinationUpdate.affectedRows) fail(409, `${source.name} destination stock changed. Refresh and retry.`);
        await connection.execute(
          `INSERT INTO inventory_transfer_items
           (id, shop_id, transfer_id, item_type, source_item_id, destination_item_id, item_name, quantity, unit)
           VALUES (?, ?, ?, 'product', ?, ?, ?, ?, 'unit')`,
          [newId(), req.shopId, transferId, source.id, destinationProductId, source.name, item.quantity]
        );
        continue;
      }

      const [materials] = await connection.execute(
        `SELECT id, name, category, description, unit_of_measure, current_stock,
                min_stock_level, max_stock_level, cost_price, batch_tracking,
                expiry_tracking, is_sellable
         FROM raw_materials
         WHERE id = ? AND shop_id = ? AND branch_id = ? AND is_active = 1
         FOR UPDATE`,
        [item.itemId, req.shopId, sourceBranchId]
      );
      if (!materials.length) fail(404, 'A source raw material is unavailable in the selected branch.');
      const source = materials[0];
      if (Number(source.current_stock) < item.quantity) {
        fail(409, `Not enough ${source.name} in stock (${source.current_stock} available).`);
      }

      const [destinationMaterials] = await connection.execute(
        `SELECT id, is_active FROM raw_materials
         WHERE shop_id = ? AND branch_id = ? AND transferred_from_id = ?
         FOR UPDATE`,
        [req.shopId, destinationBranchId, source.id]
      );
      if (destinationMaterials[0] && !destinationMaterials[0].is_active) {
        fail(409, `${source.name} is inactive in the destination branch.`);
      }
      let destinationMaterialId;
      if (destinationMaterials.length) {
        destinationMaterialId = destinationMaterials[0].id;
      } else {
        destinationMaterialId = newId();
        await connection.execute(
          `INSERT INTO raw_materials
           (id, shop_id, branch_id, transferred_from_id, name, sku, category, description,
            unit_of_measure, current_stock, min_stock_level, max_stock_level, cost_price,
            supplier_id, batch_tracking, expiry_tracking, is_sellable, is_active, created_by,
            created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, ?, ?, ?, NULL, ?, ?, ?, 1, ?, NOW(), NOW())`,
          [
            destinationMaterialId, req.shopId, destinationBranchId, source.id, source.name,
            source.category, source.description, source.unit_of_measure, source.min_stock_level,
            source.max_stock_level, source.cost_price, source.batch_tracking, source.expiry_tracking,
            source.is_sellable, req.session.userId,
          ]
        );
      }

      const [sourceUpdate] = await connection.execute(
        `UPDATE raw_materials SET current_stock = current_stock - ?
         WHERE id = ? AND shop_id = ? AND current_stock >= ?`,
        [item.quantity, source.id, req.shopId, item.quantity]
      );
      if (!sourceUpdate.affectedRows) fail(409, `${source.name} stock changed. Refresh and retry.`);
      const [destinationUpdate] = await connection.execute(
        `UPDATE raw_materials SET current_stock = current_stock + ?
         WHERE id = ? AND shop_id = ? AND branch_id = ? AND is_active = 1`,
        [item.quantity, destinationMaterialId, req.shopId, destinationBranchId]
      );
      if (!destinationUpdate.affectedRows) fail(409, `${source.name} destination stock changed. Refresh and retry.`);

      const totalCost = Math.round(item.quantity * Number(source.cost_price || 0) * 100) / 100;
      for (const [materialId, branchId, movementType, note] of [
        [source.id, sourceBranchId, 'out', `Transfer ${transferNumber} to destination branch`],
        [destinationMaterialId, destinationBranchId, 'in', `Transfer ${transferNumber} from source branch`],
      ]) {
        await connection.execute(
          `INSERT INTO raw_material_stock_movements
           (id, shop_id, branch_id, raw_material_id, movement_type, quantity, unit_cost,
            total_cost, reference_type, reference_id, notes, movement_date, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'transfer', ?, ?, CURDATE(), ?)`,
          [
            newId(), req.shopId, branchId, materialId, movementType, item.quantity,
            source.cost_price, totalCost, transferId, note, req.session.userId,
          ]
        );
      }
      await connection.execute(
        `INSERT INTO inventory_transfer_items
         (id, shop_id, transfer_id, item_type, source_item_id, destination_item_id, item_name, quantity, unit)
         VALUES (?, ?, ?, 'raw_material', ?, ?, ?, ?, ?)`,
        [
          newId(), req.shopId, transferId, source.id, destinationMaterialId,
          source.name, item.quantity, source.unit_of_measure,
        ]
      );
    }

    await connection.commit();
    transactionStarted = false;
    res.status(201).json({ success: true, transfer: { id: transferId, transfer_number: transferNumber } });
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error('Inventory transfer rollback failed:', rollbackError);
      }
    }
    throw error;
  } finally {
    connection.release();
  }
}));

module.exports = router;
