'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('raw_materials', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      name: { type: Sequelize.STRING(255), allowNull: false },
      sku: { type: Sequelize.STRING(100), allowNull: true, unique: true },
      barcode: { type: Sequelize.STRING(100), allowNull: true },
      category: { type: Sequelize.STRING(100), allowNull: true },
      description: { type: Sequelize.TEXT, allowNull: true },
      unit_of_measure: { type: Sequelize.STRING(50), defaultValue: 'pcs' },
      current_stock: { type: Sequelize.DECIMAL(10, 3), defaultValue: 0 },
      min_stock_level: { type: Sequelize.DECIMAL(10, 3), defaultValue: 0 },
      max_stock_level: { type: Sequelize.DECIMAL(10, 3), defaultValue: 0 },
      cost_price: { type: Sequelize.DECIMAL(10, 2), defaultValue: 0 },
      supplier_id: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'suppliers', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      batch_tracking: { type: Sequelize.BOOLEAN, defaultValue: false },
      expiry_tracking: { type: Sequelize.BOOLEAN, defaultValue: false },
      is_active: { type: Sequelize.BOOLEAN, defaultValue: true },
      created_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('raw_materials');
  }
};