'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('inventory', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      product_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'products', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      current_quantity: { type: Sequelize.DECIMAL(10, 3), defaultValue: 0 },
      avg_cost: { type: Sequelize.DECIMAL(12, 2), defaultValue: 0 },
      selling_price: { type: Sequelize.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
      last_buying_price: { type: Sequelize.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
      min_stock_level: { type: Sequelize.DECIMAL(10, 3), defaultValue: 10 },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });
    await queryInterface.addConstraint('inventory', {
      fields: ['shop_id', 'product_id'], type: 'unique', name: 'unique_product_inventory'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('inventory');
  }
};