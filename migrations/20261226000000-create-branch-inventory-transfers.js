'use strict';

const uuid = (Sequelize, allowNull = false) => ({
  type: Sequelize.CHAR(36).BINARY,
  allowNull,
});

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('products', 'transferred_from_id', uuid(Sequelize, true));
    await queryInterface.addConstraint('products', {
      fields: ['transferred_from_id'],
      type: 'foreign key',
      name: 'fk_products_transfer_origin',
      references: { table: 'products', field: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
    await queryInterface.addIndex('products', ['branch_id', 'transferred_from_id'], {
      unique: true,
      name: 'uq_products_branch_transfer_origin',
    });

    await queryInterface.addColumn('raw_materials', 'transferred_from_id', uuid(Sequelize, true));
    await queryInterface.addConstraint('raw_materials', {
      fields: ['transferred_from_id'],
      type: 'foreign key',
      name: 'fk_raw_materials_transfer_origin',
      references: { table: 'raw_materials', field: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
    await queryInterface.addIndex('raw_materials', ['branch_id', 'transferred_from_id'], {
      unique: true,
      name: 'uq_raw_materials_branch_transfer_origin',
    });

    await queryInterface.createTable('inventory_transfers', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      source_branch_id: {
        ...uuid(Sequelize),
        references: { model: 'branches', key: 'id' },
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      destination_branch_id: {
        ...uuid(Sequelize),
        references: { model: 'branches', key: 'id' },
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      transfer_number: { type: Sequelize.STRING(50), allowNull: false },
      created_by: {
        ...uuid(Sequelize, true),
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    });
    await queryInterface.addConstraint('inventory_transfers', {
      fields: ['shop_id', 'transfer_number'],
      type: 'unique',
      name: 'uq_inventory_transfer_number',
    });

    await queryInterface.createTable('inventory_transfer_items', {
      id: { ...uuid(Sequelize), primaryKey: true },
      shop_id: {
        ...uuid(Sequelize),
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      transfer_id: {
        ...uuid(Sequelize),
        references: { model: 'inventory_transfers', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      item_type: {
        type: Sequelize.ENUM('product', 'raw_material'),
        allowNull: false,
      },
      source_item_id: uuid(Sequelize),
      destination_item_id: uuid(Sequelize),
      item_name: { type: Sequelize.STRING(255), allowNull: false },
      quantity: { type: Sequelize.DECIMAL(10, 3), allowNull: false },
      unit: { type: Sequelize.STRING(50), allowNull: false, defaultValue: 'unit' },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    });
    await queryInterface.addIndex('inventory_transfer_items', ['shop_id', 'transfer_id'], {
      name: 'idx_inventory_transfer_items_transfer',
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('inventory_transfer_items');
    await queryInterface.dropTable('inventory_transfers');

    await queryInterface.removeIndex('raw_materials', 'uq_raw_materials_branch_transfer_origin');
    await queryInterface.removeConstraint('raw_materials', 'fk_raw_materials_transfer_origin');
    await queryInterface.removeColumn('raw_materials', 'transferred_from_id');

    await queryInterface.removeIndex('products', 'uq_products_branch_transfer_origin');
    await queryInterface.removeConstraint('products', 'fk_products_transfer_origin');
    await queryInterface.removeColumn('products', 'transferred_from_id');
  },
};
