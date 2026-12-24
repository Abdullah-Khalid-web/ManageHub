// migrations/20261107000001-create-subscriptions.js
'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('subscriptions', {
      id: {
        type: Sequelize.CHAR(36).BINARY,
        primaryKey: true,
        allowNull: false,
      },
      shop_id: {
        type: Sequelize.CHAR(36).BINARY,
        allowNull: false,
        references: { model: 'shops', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      plan_id: {
        type: Sequelize.BIGINT.UNSIGNED,
        allowNull: false,
        references: { model: 'plans', key: 'id' },
        onUpdate: 'CASCADE',
      },
      billing_cycle: {
        type: Sequelize.ENUM('monthly', 'quarterly', 'yearly'),
        allowNull: false,
        defaultValue: 'monthly',
      },
      // Snapshot fields (plan change hone par history preserve karne ke liye)
      plan_name_snapshot:    { type: Sequelize.STRING(100), allowNull: true },
      price_snapshot:        { type: Sequelize.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
      currency_snapshot:     { type: Sequelize.STRING(3), allowNull: false, defaultValue: 'PKR' },

      status: {
        type: Sequelize.ENUM(
          'pending', 'trialing', 'active',
          'past_due', 'grace', 'expired', 'cancelled', 'suspended'
        ),
        allowNull: false,
        defaultValue: 'pending',
      },
      starts_at:        { type: Sequelize.DATE, allowNull: true },
      ends_at:          { type: Sequelize.DATE, allowNull: true },
      trial_ends_at:    { type: Sequelize.DATE, allowNull: true },
      cancel_at_period_end: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      cancelled_at:     { type: Sequelize.DATE, allowNull: true },
      created_at:       { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at:       { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });

    await queryInterface.addIndex('subscriptions', ['shop_id'],            { name: 'subs_shop_id' });
    await queryInterface.addIndex('subscriptions', ['status'],             { name: 'subs_status' });
    await queryInterface.addIndex('subscriptions', ['ends_at'],            { name: 'subs_ends_at' });
    // ek shop ke paas ek waqt mein sirf ek non-terminal subscription
    await queryInterface.addIndex('subscriptions', ['shop_id', 'status'],  { name: 'subs_shop_status' });
  },

  down: async (queryInterface) => {
    await queryInterface.dropTable('subscriptions');
  },
};