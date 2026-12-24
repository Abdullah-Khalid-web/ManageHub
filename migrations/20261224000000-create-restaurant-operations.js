'use strict';

const uuid = (Sequelize, allowNull = false) => ({
  type: Sequelize.CHAR(36).BINARY,
  allowNull,
});
const branchId = (Sequelize) => ({
  ...uuid(Sequelize, true),
  references: { model: 'branches', key: 'id' },
  onDelete: 'SET NULL',
  onUpdate: 'CASCADE',
});

module.exports = {
  async up(queryInterface, Sequelize) {
    const sequelize = queryInterface.sequelize;

    await queryInterface.createTable('restaurant_menu_categories', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      branch_id: branchId(Sequelize),
      name: { type: Sequelize.STRING(100), allowNull: false },
      sort_order: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });

    await queryInterface.createTable('restaurant_menu_items', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      branch_id: branchId(Sequelize),
      category_id: {
        ...uuid(Sequelize, true),
        references: { model: 'restaurant_menu_categories', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      name: { type: Sequelize.STRING(160), allowNull: false },
      description: { type: Sequelize.TEXT, allowNull: true },
      base_price: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      is_available: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });

    await queryInterface.createTable('restaurant_menu_variants', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      menu_item_id: {
        ...uuid(Sequelize),
        references: { model: 'restaurant_menu_items', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      name: { type: Sequelize.STRING(100), allowNull: false },
      price: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
    });

    await queryInterface.createTable('restaurant_menu_addons', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      menu_item_id: {
        ...uuid(Sequelize),
        references: { model: 'restaurant_menu_items', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      name: { type: Sequelize.STRING(100), allowNull: false },
      price: { type: Sequelize.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
    });

    await queryInterface.createTable('restaurant_tables', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      branch_id: branchId(Sequelize),
      name: { type: Sequelize.STRING(80), allowNull: false },
      seats: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 2 },
      status: {
        type: Sequelize.ENUM('available', 'occupied', 'reserved', 'inactive'),
        allowNull: false,
        defaultValue: 'available',
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });

    await queryInterface.createTable('restaurant_recipe_items', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      menu_item_id: {
        ...uuid(Sequelize),
        references: { model: 'restaurant_menu_items', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      raw_material_id: {
        ...uuid(Sequelize),
        references: { model: 'raw_materials', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      quantity_required: { type: Sequelize.DECIMAL(10, 3), allowNull: false },
      unit: { type: Sequelize.STRING(50), allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    });

    await queryInterface.addConstraint('restaurant_recipe_items', {
      fields: ['menu_item_id', 'raw_material_id'],
      type: 'unique',
      name: 'uq_restaurant_recipe_material',
    });

    await queryInterface.createTable('restaurant_orders', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      branch_id: branchId(Sequelize),
      table_id: {
        ...uuid(Sequelize, true),
        references: { model: 'restaurant_tables', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      order_number: { type: Sequelize.STRING(40), allowNull: false },
      order_type: {
        type: Sequelize.ENUM('dine_in', 'takeout', 'delivery'),
        allowNull: false,
      },
      status: {
        type: Sequelize.ENUM('new', 'preparing', 'ready', 'served', 'completed', 'cancelled'),
        allowNull: false,
        defaultValue: 'new',
      },
      payment_status: {
        type: Sequelize.ENUM('unpaid', 'partial', 'paid'),
        allowNull: false,
        defaultValue: 'unpaid',
      },
      customer_name: { type: Sequelize.STRING(160), allowNull: true },
      customer_phone: { type: Sequelize.STRING(50), allowNull: true },
      subtotal: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      service_charge: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      tip: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      total_amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      notes: { type: Sequelize.TEXT, allowNull: true },
      created_by: {
        ...uuid(Sequelize, true),
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
      closed_at: { type: Sequelize.DATE, allowNull: true },
    });

    await queryInterface.addConstraint('restaurant_orders', {
      fields: ['shop_id', 'order_number'],
      type: 'unique',
      name: 'uq_restaurant_order_number',
    });

    await queryInterface.createTable('restaurant_order_items', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      order_id: {
        ...uuid(Sequelize),
        references: { model: 'restaurant_orders', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      menu_item_id: {
        ...uuid(Sequelize, true),
        references: { model: 'restaurant_menu_items', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      item_name: { type: Sequelize.STRING(160), allowNull: false },
      variant_name: { type: Sequelize.STRING(100), allowNull: true },
      quantity: { type: Sequelize.DECIMAL(10, 3), allowNull: false },
      unit_price: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      total_price: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      addons: { type: Sequelize.JSON, allowNull: true },
      notes: { type: Sequelize.STRING(255), allowNull: true },
      kitchen_status: {
        type: Sequelize.ENUM('queued', 'preparing', 'ready', 'served'),
        allowNull: false,
        defaultValue: 'queued',
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    });

    await queryInterface.createTable('restaurant_order_payments', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      order_id: {
        ...uuid(Sequelize),
        references: { model: 'restaurant_orders', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      split_label: { type: Sequelize.STRING(100), allowNull: true },
      payment_method: { type: Sequelize.STRING(40), allowNull: false },
      amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      reference: { type: Sequelize.STRING(120), allowNull: true },
      created_by: {
        ...uuid(Sequelize, true),
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    });

    await queryInterface.createTable('restaurant_shifts', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      branch_id: branchId(Sequelize),
      status: {
        type: Sequelize.ENUM('open', 'closed'),
        allowNull: false,
        defaultValue: 'open',
      },
      opening_cash: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      expected_cash: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      closing_cash: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      cash_difference: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      opened_by: {
        ...uuid(Sequelize, true),
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      closed_by: {
        ...uuid(Sequelize, true),
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      opened_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      closed_at: { type: Sequelize.DATE, allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
    });

    const [businessTypes] = await sequelize.query(
      `SELECT id FROM business_types WHERE slug = 'restaurant' LIMIT 1`
    );
    if (!businessTypes.length) {
      await queryInterface.bulkInsert('business_types', [{
        name: 'Restaurant',
        slug: 'restaurant',
        description: 'Restaurant, cafe, and food-service operations',
        is_active: true,
        created_at: new Date(),
        updated_at: new Date(),
      }]);
    }

    const [restaurantTypes] = await sequelize.query(
      `SELECT id FROM business_types WHERE slug = 'restaurant' LIMIT 1`
    );
    const [restaurantModules] = await sequelize.query(
      `SELECT id FROM modules WHERE slug = 'restaurant_operations' LIMIT 1`
    );
    if (!restaurantModules.length) {
      await queryInterface.bulkInsert('modules', [{
        name: 'Restaurant Operations',
        slug: 'restaurant_operations',
        description: 'Restaurant menus, orders, kitchen, recipes, and closeout',
        is_active: true,
        created_at: new Date(),
        updated_at: new Date(),
      }]);
    }

    const [moduleRows] = await sequelize.query(
      `SELECT id FROM modules WHERE slug = 'restaurant_operations' LIMIT 1`
    );
    await sequelize.query(
      `INSERT IGNORE INTO business_type_modules (business_type_id, module_id)
       VALUES (?, ?)`,
      { replacements: [restaurantTypes[0].id, moduleRows[0].id] }
    );
    await sequelize.query(
      `INSERT IGNORE INTO plan_business_types (plan_id, business_type_id)
       SELECT id, ? FROM plans`,
      { replacements: [restaurantTypes[0].id] }
    );
    await sequelize.query(
      `INSERT IGNORE INTO plan_features (plan_id, module_id, enabled)
       SELECT pbt.plan_id, ?, 1
       FROM plan_business_types pbt
       WHERE pbt.business_type_id = ?`,
      { replacements: [moduleRows[0].id, restaurantTypes[0].id] }
    );
  },

  async down(queryInterface) {
    const sequelize = queryInterface.sequelize;
    const [restaurantTypes] = await sequelize.query(
      `SELECT id FROM business_types WHERE slug = 'restaurant' LIMIT 1`
    );
    const [restaurantModules] = await sequelize.query(
      `SELECT id FROM modules WHERE slug = 'restaurant_operations' LIMIT 1`
    );

    if (restaurantModules.length) {
      await sequelize.query(
        `DELETE FROM plan_features WHERE module_id = ?`,
        { replacements: [restaurantModules[0].id] }
      );
      await sequelize.query(
        `DELETE FROM business_type_modules WHERE module_id = ?`,
        { replacements: [restaurantModules[0].id] }
      );
    }
    if (restaurantTypes.length) {
      await sequelize.query(
        `DELETE FROM plan_business_types WHERE business_type_id = ?`,
        { replacements: [restaurantTypes[0].id] }
      );
    }
    if (restaurantModules.length) {
      await sequelize.query(
        `DELETE FROM modules WHERE id = ?`,
        { replacements: [restaurantModules[0].id] }
      );
    }

    for (const table of [
      'restaurant_shifts',
      'restaurant_order_payments',
      'restaurant_order_items',
      'restaurant_orders',
      'restaurant_recipe_items',
      'restaurant_tables',
      'restaurant_menu_addons',
      'restaurant_menu_variants',
      'restaurant_menu_items',
      'restaurant_menu_categories',
    ]) {
      await queryInterface.dropTable(table);
    }
  },
};
