'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('bills', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      bill_number: { type: Sequelize.STRING(50), allowNull: false, unique: true },
      customer_id: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'customers', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      customer_name: { type: Sequelize.STRING(255), allowNull: true },
      customer_phone: { type: Sequelize.STRING(50), allowNull: true },
      subtotal: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      discount: { type: Sequelize.DECIMAL(10, 2), defaultValue: 0 },
      tax: { type: Sequelize.DECIMAL(10, 2), defaultValue: 0 },
      total_amount: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      paid_amount: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      due_amount: { type: Sequelize.DECIMAL(10, 2), defaultValue: 0 },
      payment_method: { type: Sequelize.STRING(50), allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      created_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addIndex('bills', ['shop_id']);
    await queryInterface.addIndex('bills', ['customer_id']);
  },
  async down(queryInterface) {
    await queryInterface.dropTable('bills');
  }
};