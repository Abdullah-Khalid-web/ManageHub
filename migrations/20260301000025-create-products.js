'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('products', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      name: { type: Sequelize.STRING(255), allowNull: false },
      brand: { type: Sequelize.STRING(255), allowNull: true },
      category: { type: Sequelize.STRING(255), allowNull: true },
      size: { type: Sequelize.STRING(100), allowNull: true },
      sku: { type: Sequelize.STRING(100), allowNull: true },
      barcode: { type: Sequelize.STRING(100), allowNull: true },
      active: { type: Sequelize.STRING(50), allowNull: true },
      status: { type: Sequelize.ENUM('active', 'inactive'), defaultValue: 'active' },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });
    await queryInterface.addIndex('products', ['shop_id']);
    await queryInterface.addIndex('products', ['category']);
    await queryInterface.addIndex('products', ['sku']);
    await queryInterface.addIndex('products', ['barcode']);
  },
  async down(queryInterface) {
    await queryInterface.dropTable('products');
  }
};