'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('supplier_transactions', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      supplier_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'suppliers', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      type: { type: Sequelize.ENUM('credit', 'debit'), allowNull: false },
      amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      description: { type: Sequelize.TEXT, allowNull: true },
      reference_type: { type: Sequelize.ENUM('stock_in', 'payment', 'adjustment', 'other'), defaultValue: 'stock_in' },
      reference_id: { type: Sequelize.DataTypes.UUID, allowNull: true },
      created_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('supplier_transactions');
  }
};