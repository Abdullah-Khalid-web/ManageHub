'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('stock_in', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      product_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'products', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      batch_number: { type: Sequelize.STRING(100), allowNull: true },
      quantity: { type: Sequelize.DECIMAL(10, 3), allowNull: false },
      unit_price: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      buying_price: { type: Sequelize.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
      selling_price: { type: Sequelize.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
      total_buying_value: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      expiry_date: { type: Sequelize.DATEONLY, allowNull: true },
      supplier_id: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'suppliers', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      transaction_type: { type: Sequelize.ENUM('credit', 'cash', 'partial'), defaultValue: 'credit' },
      payment_amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      notes: { type: Sequelize.TEXT, allowNull: true },
      received_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('stock_in');
  }
};