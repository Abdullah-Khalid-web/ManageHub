'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.addIndex('customers', ['shop_id', 'phone'], {
      name: 'idx_customers_shop_phone'
    });

    await queryInterface.addIndex('customers', ['shop_id', 'branch_id'], {
      name: 'idx_customers_shop_branch'
    });

    await queryInterface.addIndex('bills', ['customer_id'], {
      name: 'idx_bills_customer'
    });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('customers', 'idx_customers_shop_phone');
    await queryInterface.removeIndex('customers', 'idx_customers_shop_branch');
    await queryInterface.removeIndex('bills', 'idx_bills_customer');
  }
};