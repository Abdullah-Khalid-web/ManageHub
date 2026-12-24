'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('subscription_items', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      subscription_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        // references: { model: 'subscriptions', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' <-- IS LINE KO HATA DEIN
      },
      item_type: {
        type: Sequelize.ENUM('plan','addon','extra_users','extra_branches','extra_storage'),
        allowNull: false
      },
      item_name: { type: Sequelize.STRING(255), allowNull: false },
      quantity: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      unit_price: { type: Sequelize.DECIMAL(10,2), allowNull: false, defaultValue: 0 },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addIndex('subscription_items', ['subscription_id']);
  },
  async down(queryInterface) {
    await queryInterface.dropTable('subscription_items');
  }
};