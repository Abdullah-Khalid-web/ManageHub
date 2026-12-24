// migrations/20261107000003-invoice-provider-ref.js
'use strict';
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('subscription_invoices', 'provider', {
      type: Sequelize.STRING(50), allowNull: true,
    });
    await queryInterface.addColumn('subscription_invoices', 'provider_reference', {
      type: Sequelize.STRING(255), allowNull: true,
    });
    await queryInterface.addColumn('subscription_invoices', 'payment_method', {
      type: Sequelize.STRING(50), allowNull: true,
    });
    await queryInterface.addIndex('subscription_invoices', ['provider', 'provider_reference'], {
      name: 'inv_provider_ref', unique: false,
    });
  },
  down: async (queryInterface) => {
    await queryInterface.removeIndex('subscription_invoices', 'inv_provider_ref');
    await queryInterface.removeColumn('subscription_invoices', 'payment_method');
    await queryInterface.removeColumn('subscription_invoices', 'provider_reference');
    await queryInterface.removeColumn('subscription_invoices', 'provider');
  },
};