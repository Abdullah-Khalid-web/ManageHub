'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('subscription_events', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      subscription_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        // references: { model: 'subscriptions', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'  <-- IS LINE KO HATA DEIN
      },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      event_type: {
        type: Sequelize.ENUM('created','renewed','upgraded','downgraded','cancelled','expired','reactivated','suspended','grace_started','payment_failed'),
        allowNull: false
      },
      from_plan_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true },
      to_plan_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true },
      metadata: { type: Sequelize.JSON, allowNull: true },
      created_by: { type: Sequelize.DataTypes.UUID, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addIndex('subscription_events', ['subscription_id']);
    await queryInterface.addIndex('subscription_events', ['shop_id']);
  },
  async down(queryInterface) {
    await queryInterface.dropTable('subscription_events');
  }
};