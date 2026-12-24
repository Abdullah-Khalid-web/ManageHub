'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('bills', 'change_amount', {
      type: Sequelize.DataTypes.DECIMAL(10, 2),
      allowNull: false,
      defaultValue: 0,
      after: 'due_amount'
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('bills', 'change_amount');
  }
};