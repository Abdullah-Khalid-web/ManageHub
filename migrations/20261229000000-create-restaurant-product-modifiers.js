'use strict';

const crypto = require('crypto');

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

const optionTables = [
  'restaurant_product_addon_ingredients',
  'restaurant_product_addons',
  'restaurant_product_variant_ingredients',
  'restaurant_product_variants',
];

module.exports = {
  async up(queryInterface, Sequelize) {
    const sequelize = queryInterface.sequelize;

    await queryInterface.createTable('restaurant_product_variants', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      branch_id: branchId(Sequelize),
      product_id: {
        ...uuid(Sequelize),
        references: { model: 'products', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      name: { type: Sequelize.STRING(100), allowNull: false },
      price: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });

    await queryInterface.createTable('restaurant_product_variant_ingredients', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      branch_id: branchId(Sequelize),
      variant_id: {
        ...uuid(Sequelize),
        references: { model: 'restaurant_product_variants', key: 'id' },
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
    await queryInterface.addConstraint('restaurant_product_variant_ingredients', {
      fields: ['variant_id', 'raw_material_id'],
      type: 'unique',
      name: 'uq_restaurant_variant_ingredient',
    });

    await queryInterface.createTable('restaurant_product_addons', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      branch_id: branchId(Sequelize),
      product_id: {
        ...uuid(Sequelize),
        references: { model: 'products', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      name: { type: Sequelize.STRING(100), allowNull: false },
      price: { type: Sequelize.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });

    await queryInterface.createTable('restaurant_product_addon_ingredients', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      branch_id: branchId(Sequelize),
      addon_id: {
        ...uuid(Sequelize),
        references: { model: 'restaurant_product_addons', key: 'id' },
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
    await queryInterface.addConstraint('restaurant_product_addon_ingredients', {
      fields: ['addon_id', 'raw_material_id'],
      type: 'unique',
      name: 'uq_restaurant_addon_ingredient',
    });

    await queryInterface.addIndex('restaurant_product_variants', ['shop_id', 'product_id', 'branch_id', 'is_active'], {
      name: 'idx_restaurant_variants_product_branch_active',
    });
    await queryInterface.addIndex('restaurant_product_addons', ['shop_id', 'product_id', 'branch_id', 'is_active'], {
      name: 'idx_restaurant_addons_product_branch_active',
    });

    const { QueryTypes } = Sequelize;
    const legacyOptions = await sequelize.query(
      `SELECT v.id, v.shop_id, mi.branch_id, mi.product_id, v.name, v.price, v.is_active
       FROM restaurant_menu_variants v
       JOIN restaurant_menu_items mi ON mi.id = v.menu_item_id AND mi.shop_id = v.shop_id
       WHERE mi.product_id IS NOT NULL`,
      { type: QueryTypes.SELECT }
    );
    for (const option of legacyOptions) {
      const branches = option.branch_id
        ? [{ id: option.branch_id }]
        : await sequelize.query(
          `SELECT id FROM branches WHERE shop_id = ? AND status = 'active' ORDER BY is_main DESC, created_at`,
          { replacements: [option.shop_id], type: QueryTypes.SELECT }
        );
      const targets = branches.length ? branches : [{ id: null }];
      for (const [index, target] of targets.entries()) {
        await sequelize.query(
          `INSERT INTO restaurant_product_variants
           (id, shop_id, branch_id, product_id, name, price, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
          {
            replacements: [
              index === 0 ? option.id : crypto.randomUUID(),
              option.shop_id,
              target.id,
              option.product_id,
              option.name,
              option.price,
              option.is_active,
            ],
            type: QueryTypes.INSERT,
          }
        );
      }
    }

    const legacyAddons = await sequelize.query(
      `SELECT a.id, a.shop_id, mi.branch_id, mi.product_id, a.name, a.price, a.is_active
       FROM restaurant_menu_addons a
       JOIN restaurant_menu_items mi ON mi.id = a.menu_item_id AND mi.shop_id = a.shop_id
       WHERE mi.product_id IS NOT NULL`,
      { type: QueryTypes.SELECT }
    );
    for (const option of legacyAddons) {
      const branches = option.branch_id
        ? [{ id: option.branch_id }]
        : await sequelize.query(
          `SELECT id FROM branches WHERE shop_id = ? AND status = 'active' ORDER BY is_main DESC, created_at`,
          { replacements: [option.shop_id], type: QueryTypes.SELECT }
        );
      const targets = branches.length ? branches : [{ id: null }];
      for (const [index, target] of targets.entries()) {
        await sequelize.query(
          `INSERT INTO restaurant_product_addons
           (id, shop_id, branch_id, product_id, name, price, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
          {
            replacements: [
              index === 0 ? option.id : crypto.randomUUID(),
              option.shop_id,
              target.id,
              option.product_id,
              option.name,
              option.price,
              option.is_active,
            ],
            type: QueryTypes.INSERT,
          }
        );
      }
    }
  },

  async down(queryInterface) {
    for (const table of optionTables) {
      await queryInterface.dropTable(table);
    }
  },
};
