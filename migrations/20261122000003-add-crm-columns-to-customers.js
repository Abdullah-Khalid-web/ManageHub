'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('customers', 'total_spent', {
      type: Sequelize.DataTypes.DECIMAL(12, 2),
      allowNull: false,
      defaultValue: 0,
      after: 'credit_limit'
    });

    await queryInterface.addColumn('customers', 'total_bills', {
      type: Sequelize.DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      after: 'total_spent'
    });

    await queryInterface.addColumn('customers', 'last_purchase_at', {
      type: Sequelize.DataTypes.DATE,
      allowNull: true,
      after: 'total_bills'
    });

    await queryInterface.addColumn('customers', 'is_pos_customer', {
      type: Sequelize.DataTypes.TINYINT(1),
      allowNull: false,
      defaultValue: 0,
      after: 'last_purchase_at'
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('customers', 'is_pos_customer');
    await queryInterface.removeColumn('customers', 'last_purchase_at');
    await queryInterface.removeColumn('customers', 'total_bills');
    await queryInterface.removeColumn('customers', 'total_spent');
  }
};