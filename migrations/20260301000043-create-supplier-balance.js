'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('supplier_balance', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      supplier_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'suppliers', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      total_debit: { type: Sequelize.DECIMAL(12, 2), defaultValue: 0 },
      total_credit: { type: Sequelize.DECIMAL(12, 2), defaultValue: 0 },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });

    await queryInterface.addConstraint('supplier_balance', {
      fields: ['shop_id', 'supplier_id'], type: 'unique', name: 'unique_supplier_balance'
    });

    await queryInterface.sequelize.query(
      "ALTER TABLE supplier_balance ADD COLUMN balance DECIMAL(12,2) GENERATED ALWAYS AS (total_debit - total_credit) STORED;"
    );
  },
  async down(queryInterface) {
    await queryInterface.dropTable('supplier_balance');
  }
};