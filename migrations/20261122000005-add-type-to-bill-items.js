'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('bill_items', 'type', {
      type: Sequelize.DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'sale',
      after: 'total_price'
    });

    await queryInterface.addColumn('bill_items', 'reference_bill_id', {
      type: Sequelize.DataTypes.UUID,
      allowNull: true,
      after: 'type'
    });

    await queryInterface.addIndex('bill_items', ['shop_id', 'type'], {
      name: 'idx_bill_items_shop_type'
    });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('bill_items', 'idx_bill_items_shop_type');
    await queryInterface.removeColumn('bill_items', 'reference_bill_id');
    await queryInterface.removeColumn('bill_items', 'type');
  }
};