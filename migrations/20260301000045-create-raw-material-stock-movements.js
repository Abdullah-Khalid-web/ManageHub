'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('raw_material_stock_movements', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      raw_material_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'raw_materials', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      batch_number: { type: Sequelize.STRING(100), allowNull: true },
      movement_type: { type: Sequelize.ENUM('in', 'out', 'adjustment'), allowNull: false },
      quantity: { type: Sequelize.DECIMAL(10, 3), allowNull: false },
      unit_cost: { type: Sequelize.DECIMAL(10, 2), defaultValue: 0 },
      total_cost: { type: Sequelize.DECIMAL(10, 2), defaultValue: 0 },
      reference_type: { type: Sequelize.ENUM('purchase', 'production', 'waste', 'adjustment', 'transfer'), allowNull: false },
      reference_id: { type: Sequelize.DataTypes.UUID, allowNull: true },
      supplier_id: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'suppliers', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      notes: { type: Sequelize.TEXT, allowNull: true },
      movement_date: { type: Sequelize.DATEONLY, allowNull: false },
      expiry_date: { type: Sequelize.DATEONLY, allowNull: true },
      created_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('raw_material_stock_movements');
  }
};