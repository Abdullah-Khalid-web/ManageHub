
'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('supplier_balance', 'branch_id', {
      type: Sequelize.UUID,
      allowNull: true,
      after: 'shop_id',
    });

    await queryInterface.addIndex('supplier_balance', ['branch_id'], {
      name: 'supplier_balance_branch_id',
    });
  },

  down: async (queryInterface) => {
    await queryInterface.removeIndex(
      'supplier_balance',
      'supplier_balance_branch_id'
    );

    await queryInterface.removeColumn(
      'supplier_balance',
      'branch_id'
    );
  },
};
