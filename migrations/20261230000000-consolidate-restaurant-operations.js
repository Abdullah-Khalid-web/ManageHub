'use strict';

const crypto = require('crypto');

const redundantTables = [
  'restaurant_product_addon_ingredients',
  'restaurant_product_addons',
  'restaurant_product_variant_ingredients',
  'restaurant_product_variants',
  'restaurant_order_payments',
  'restaurant_order_items',
  'restaurant_orders',
  'restaurant_shifts',
  'restaurant_recipe_items',
  'restaurant_menu_addons',
  'restaurant_menu_variants',
  'restaurant_menu_items',
  'restaurant_menu_categories',
];
const tablesThatMustBeEmpty = [
  'restaurant_order_payments',
  'restaurant_order_items',
  'restaurant_orders',
  'restaurant_shifts',
];

const readOptions = async (sequelize, table, QueryTypes) => {
  return sequelize.query(
    `SELECT opt.id, opt.shop_id, opt.branch_id, opt.product_id,
            opt.name, opt.price, opt.is_active,
            parent.name AS parent_name, parent.category AS parent_category
     FROM ${table} opt
     JOIN products parent ON parent.id = opt.product_id AND parent.shop_id = opt.shop_id
     ORDER BY opt.product_id, opt.name`,
    { type: QueryTypes.SELECT }
  );
};

const migrateOptions = async (sequelize, table, recipeTable, ownerKey, optionType) => {
  const { QueryTypes } = require('sequelize');
  const options = await readOptions(sequelize, table, QueryTypes);
  for (const option of options) {
    const productId = crypto.randomUUID();
    const status = Number(option.is_active) === 1 ? 'active' : 'inactive';
    await sequelize.query(
      `INSERT INTO products
       (id, shop_id, branch_id, name, category, size, status, parent_product_id, option_type, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      {
        replacements: [
          productId,
          option.shop_id,
          option.branch_id,
          option.parent_name,
          option.parent_category,
          option.name,
          status,
          option.product_id,
          optionType,
        ],
        type: QueryTypes.INSERT,
      }
    );
    await sequelize.query(
      `INSERT INTO inventory
       (id, shop_id, branch_id, product_id, current_quantity, avg_cost, selling_price, last_buying_price)
       VALUES (?, ?, ?, ?, 0, 0, ?, 0)`,
      {
        replacements: [crypto.randomUUID(), option.shop_id, option.branch_id, productId, option.price],
        type: QueryTypes.INSERT,
      }
    );

    const recipes = recipeTable
      ? await sequelize.query(
        `SELECT raw_material_id, quantity_required, unit
         FROM ${recipeTable}
         WHERE shop_id = ? AND ${ownerKey} = ?`,
        { replacements: [option.shop_id, option.id], type: QueryTypes.SELECT }
      )
      : [];
    for (const recipe of recipes) {
      await sequelize.query(
        `INSERT INTO ingredients
         (id, shop_id, branch_id, main_product_id, raw_material_id, quantity_required, unit)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        {
          replacements: [
            crypto.randomUUID(),
            option.shop_id,
            option.branch_id,
            productId,
            recipe.raw_material_id,
            recipe.quantity_required,
            recipe.unit,
          ],
          type: QueryTypes.INSERT,
        }
      );
    }
  }
};

module.exports = {
  async up(queryInterface, Sequelize) {
    const sequelize = queryInterface.sequelize;
    const { QueryTypes } = Sequelize;
    const tableNames = await queryInterface.showAllTables();
    const existingTables = new Set(tableNames.map((table) =>
      String(typeof table === 'string' ? table : table.tableName).toLowerCase()
    ));
    const hasTable = (table) => existingTables.has(table.toLowerCase());
    const tablesToRemove = redundantTables.filter(hasTable);

    for (const table of tablesThatMustBeEmpty.filter(hasTable)) {
      const [{ row_count: rowCount }] = await sequelize.query(
        `SELECT COUNT(*) AS row_count FROM \`${table}\``,
        { type: QueryTypes.SELECT }
      );
      if (Number(rowCount) > 0) {
        throw new Error(
          `Cannot remove ${table}: it contains ${rowCount} rows. Export or migrate this data before consolidating Restaurant tables.`
        );
      }
    }
    if (hasTable('restaurant_menu_items')) {
      const [{ unlinked_menu_items: unlinkedMenuItems }] = await sequelize.query(
        `SELECT COUNT(*) AS unlinked_menu_items
         FROM restaurant_menu_items mi
         LEFT JOIN products p ON p.id = mi.product_id AND p.shop_id = mi.shop_id
         WHERE mi.product_id IS NULL OR p.id IS NULL`,
        { type: QueryTypes.SELECT }
      );
      if (Number(unlinkedMenuItems) > 0) {
        throw new Error(
          `Cannot remove restaurant_menu_items: ${unlinkedMenuItems} entries are not linked to Products. Link them before consolidating Restaurant tables.`
        );
      }
    }

    await queryInterface.addColumn('products', 'parent_product_id', {
      type: Sequelize.DataTypes.UUID,
      allowNull: true,
      references: { model: 'products', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    });
    await queryInterface.addColumn('products', 'option_type', {
      type: Sequelize.STRING(20),
      allowNull: true,
    });
    await queryInterface.addColumn('bills', 'restaurant_order_type', {
      type: Sequelize.STRING(20),
      allowNull: true,
    });
    await queryInterface.addColumn('bills', 'restaurant_status', {
      type: Sequelize.STRING(20),
      allowNull: true,
    });
    await queryInterface.addColumn('bills', 'restaurant_table_id', {
      type: Sequelize.DataTypes.UUID,
      allowNull: true,
      references: { model: 'restaurant_tables', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
    await queryInterface.addColumn('bills', 'restaurant_service_charge', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: false,
      defaultValue: 0,
    });
    await queryInterface.addColumn('bills', 'restaurant_tip', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: false,
      defaultValue: 0,
    });
    await queryInterface.addColumn('bill_items', 'item_name', {
      type: Sequelize.STRING(255),
      allowNull: true,
    });
    await queryInterface.addColumn('bill_items', 'variant_name', {
      type: Sequelize.STRING(100),
      allowNull: true,
    });
    await queryInterface.addColumn('bill_items', 'addons', {
      type: Sequelize.JSON,
      allowNull: true,
    });
    await queryInterface.addColumn('bill_items', 'item_notes', {
      type: Sequelize.STRING(255),
      allowNull: true,
    });
    await queryInterface.addColumn('bill_items', 'kitchen_status', {
      type: Sequelize.STRING(20),
      allowNull: true,
    });

    await queryInterface.addIndex('products', ['shop_id', 'parent_product_id', 'option_type', 'status'], {
      name: 'idx_products_menu_options',
    });
    await queryInterface.addIndex('bills', ['shop_id', 'branch_id', 'restaurant_status', 'created_at'], {
      name: 'idx_bills_restaurant_kitchen',
    });
    await queryInterface.addIndex('bill_items', ['shop_id', 'bill_id', 'kitchen_status'], {
      name: 'idx_bill_items_kitchen',
    });

    if (hasTable('restaurant_recipe_items') && hasTable('restaurant_menu_items')) {
      await sequelize.query(
        `INSERT IGNORE INTO ingredients
         (id, shop_id, branch_id, main_product_id, raw_material_id, quantity_required, unit)
         SELECT UUID(), ri.shop_id, mi.branch_id, mi.product_id, ri.raw_material_id,
                ri.quantity_required, ri.unit
         FROM restaurant_recipe_items ri
         JOIN restaurant_menu_items mi ON mi.id = ri.menu_item_id AND mi.shop_id = ri.shop_id
         JOIN raw_materials rm ON rm.id = ri.raw_material_id AND rm.shop_id = ri.shop_id`,
        { type: QueryTypes.INSERT }
      );
    }

    if (hasTable('restaurant_product_variants')) {
      await migrateOptions(
        sequelize,
        'restaurant_product_variants',
        hasTable('restaurant_product_variant_ingredients') ? 'restaurant_product_variant_ingredients' : null,
        'variant_id',
        'variant'
      );
    }
    if (hasTable('restaurant_product_addons')) {
      await migrateOptions(
        sequelize,
        'restaurant_product_addons',
        hasTable('restaurant_product_addon_ingredients') ? 'restaurant_product_addon_ingredients' : null,
        'addon_id',
        'addon'
      );
    }

    for (const table of tablesToRemove) {
      await queryInterface.dropTable(table);
    }
  },

  async down() {
    throw new Error('Restaurant table consolidation is intentionally irreversible after it migrates product recipes.');
  },
};
