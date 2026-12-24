'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('restaurant_order_items', 'product_id', {
      type: Sequelize.CHAR(36).BINARY,
      allowNull: true,
    });
    await queryInterface.addConstraint('restaurant_order_items', {
      fields: ['product_id'],
      type: 'foreign key',
      name: 'fk_restaurant_order_items_product',
      references: { table: 'products', field: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
    await queryInterface.addIndex('restaurant_order_items', ['shop_id', 'product_id'], {
      name: 'idx_restaurant_order_items_product',
    });

    await queryInterface.addColumn('restaurant_menu_items', 'product_id', {
      type: Sequelize.CHAR(36).BINARY,
      allowNull: true,
    });
    await queryInterface.addConstraint('restaurant_menu_items', {
      fields: ['product_id'],
      type: 'foreign key',
      name: 'fk_restaurant_menu_items_product',
      references: { table: 'products', field: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
    await queryInterface.addIndex('restaurant_menu_items', ['shop_id', 'product_id'], {
      name: 'idx_restaurant_menu_items_product',
    });

    const sequelize = queryInterface.sequelize;
    const { QueryTypes } = Sequelize;
    const menuItems = await sequelize.query(
      `SELECT mi.id, mi.shop_id, mi.branch_id, mi.name, mi.base_price, mi.is_available,
              mi.product_id, mc.name AS category
       FROM restaurant_menu_items mi
       LEFT JOIN restaurant_menu_categories mc ON mc.id = mi.category_id
       ORDER BY mi.created_at`,
      { type: QueryTypes.SELECT }
    );
    const [legacyOptions] = await sequelize.query(
      `SELECT
         (SELECT COUNT(*) FROM restaurant_menu_variants) AS variant_count,
         (SELECT COUNT(*) FROM restaurant_menu_addons) AS addon_count`,
      { type: QueryTypes.SELECT }
    );
    if (Number(legacyOptions.variant_count) || Number(legacyOptions.addon_count)) {
      console.warn(
        `Legacy restaurant menu has ${legacyOptions.variant_count} variants and ` +
        `${legacyOptions.addon_count} add-ons. Their prices will be migrated to menu options, ` +
        'but they have no modifier ingredient recipes and must be configured before sale.'
      );
    }
    for (const menuItem of menuItems) {
      let productId = menuItem.product_id;
      if (!productId) {
        const existing = await sequelize.query(
          `SELECT p.id FROM products p
           WHERE p.shop_id = ? AND p.branch_id <=> ? AND p.name = ? AND p.category <=> ?
           ORDER BY p.created_at LIMIT 1`,
          {
            replacements: [menuItem.shop_id, menuItem.branch_id, menuItem.name, menuItem.category],
            type: QueryTypes.SELECT,
          }
        );
        productId = existing[0]?.id || require('crypto').randomUUID();
        if (!existing.length) {
          await sequelize.query(
            `INSERT INTO products
             (id, shop_id, branch_id, name, category, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            {
              replacements: [
                productId, menuItem.shop_id, menuItem.branch_id, menuItem.name,
                menuItem.category, menuItem.is_available ? 'active' : 'inactive',
              ],
              type: QueryTypes.INSERT,
            }
          );
        }
        await sequelize.query(
          `UPDATE restaurant_menu_items SET product_id = ? WHERE id = ? AND shop_id = ?`,
          { replacements: [productId, menuItem.id, menuItem.shop_id], type: QueryTypes.UPDATE }
        );
      }

      await sequelize.query(
        `INSERT INTO inventory (id, shop_id, branch_id, product_id, current_quantity, avg_cost, selling_price)
         VALUES (?, ?, ?, ?, 0, 0, ?)
         ON DUPLICATE KEY UPDATE selling_price = IF(selling_price = 0, VALUES(selling_price), selling_price)`,
        {
          replacements: [
            require('crypto').randomUUID(), menuItem.shop_id, menuItem.branch_id, productId, menuItem.base_price,
          ],
          type: QueryTypes.INSERT,
        }
      );

      const recipes = await sequelize.query(
        `SELECT ri.raw_material_id, ri.quantity_required, ri.unit, rm.unit_of_measure
         FROM restaurant_recipe_items ri
         JOIN raw_materials rm ON rm.id = ri.raw_material_id AND rm.shop_id = ri.shop_id
         WHERE ri.shop_id = ? AND ri.menu_item_id = ?`,
        { replacements: [menuItem.shop_id, menuItem.id], type: QueryTypes.SELECT }
      );
      for (const recipe of recipes) {
        if (String(recipe.unit || '').trim().toLowerCase() !== String(recipe.unit_of_measure || '').trim().toLowerCase()) {
          console.warn(
            `Skipping legacy restaurant recipe for "${menuItem.name}": ` +
            `recipe unit "${recipe.unit}" does not match stock unit "${recipe.unit_of_measure}". ` +
            'Correct the recipe in Products after migration.'
          );
          continue;
        }
        await sequelize.query(
          `INSERT IGNORE INTO ingredients
           (id, shop_id, branch_id, main_product_id, raw_material_id, quantity_required, unit)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          {
            replacements: [
              require('crypto').randomUUID(), menuItem.shop_id, menuItem.branch_id, productId,
              recipe.raw_material_id, recipe.quantity_required, recipe.unit,
            ],
            type: QueryTypes.INSERT,
          }
        );
      }
    }

    await sequelize.query(
      `UPDATE restaurant_order_items oi
       JOIN restaurant_menu_items mi ON mi.id = oi.menu_item_id AND mi.shop_id = oi.shop_id
       SET oi.product_id = mi.product_id
       WHERE oi.product_id IS NULL`
    );
  },

  async down(queryInterface) {
    await queryInterface.removeConstraint('restaurant_menu_items', 'fk_restaurant_menu_items_product');
    await queryInterface.removeIndex('restaurant_menu_items', 'idx_restaurant_menu_items_product');
    await queryInterface.removeColumn('restaurant_menu_items', 'product_id');
    await queryInterface.removeConstraint('restaurant_order_items', 'fk_restaurant_order_items_product');
    await queryInterface.removeIndex('restaurant_order_items', 'idx_restaurant_order_items_product');
    await queryInterface.removeColumn('restaurant_order_items', 'product_id');
  },
};
