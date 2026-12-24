
'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('supplier_transactions', 'branch_id', {
      type: Sequelize.UUID,
      allowNull: true,
      after: 'shop_id',
    });

    await queryInterface.addIndex('supplier_transactions', ['branch_id'], {
      name: 'supplier_transactions_branch_id',
    });
  },

  down: async (queryInterface) => {
    await queryInterface.removeIndex(
      'supplier_transactions',
      'supplier_transactions_branch_id'
    );

    await queryInterface.removeColumn(
      'supplier_transactions',
      'branch_id'
    );
  },
};
