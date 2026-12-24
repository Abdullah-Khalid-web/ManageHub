'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('bill_items', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      bill_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'bills', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      product_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'products', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      batch_number: { type: Sequelize.STRING(100), allowNull: true },
      quantity: { type: Sequelize.DECIMAL(10, 3), allowNull: false },
      unit_price: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      total_price: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      sold_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('bill_items');
  }
};