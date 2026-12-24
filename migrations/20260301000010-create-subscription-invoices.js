'use strict';
module.exports = {
  async up(queryInterface, DataTypes) { 
    await queryInterface.createTable('subscription_invoices', {
      id: { type: DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      subscription_id: {
        type: DataTypes.UUID, allowNull: false, 
        // FIX: 'subscriptions' table abhi nahi bani, isliye FK hata diya
      },
      invoice_number: { type: DataTypes.STRING(50), allowNull: false, unique: true },
      subtotal: { type: DataTypes.DECIMAL(10,2), allowNull: false, defaultValue: 0 },
      discount: { type: DataTypes.DECIMAL(10,2), allowNull: false, defaultValue: 0 },
      tax: { type: DataTypes.DECIMAL(10,2), allowNull: false, defaultValue: 0 },
      total: { type: DataTypes.DECIMAL(10,2), allowNull: false, defaultValue: 0 },
      currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: 'PKR' },
      status: { type: DataTypes.ENUM('draft','pending','paid','failed','refunded','void'), defaultValue: 'pending' },
      due_at: { type: DataTypes.DATE, allowNull: true },
      paid_at: { type: DataTypes.DATE, allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addIndex('subscription_invoices', ['shop_id']);
    await queryInterface.addIndex('subscription_invoices', ['subscription_id']);
  },
  async down(queryInterface) {
    await queryInterface.dropTable('subscription_invoices');
  }
};