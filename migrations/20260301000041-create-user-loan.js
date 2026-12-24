'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('user_loan', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      user_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      loan_number: { type: Sequelize.STRING(50), allowNull: false, unique: true },
      loan_type: { type: Sequelize.ENUM('full', 'installment'), defaultValue: 'full' },
      total_amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      total_paid: { type: Sequelize.DECIMAL(12, 2), defaultValue: 0 },
      installments: { type: Sequelize.INTEGER, defaultValue: 1 },
      installment_amount: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      description: { type: Sequelize.TEXT, allowNull: true },
      loan_date: { type: Sequelize.DATEONLY, allowNull: false },
      status: { type: Sequelize.ENUM('active', 'paid', 'cancelled'), defaultValue: 'active' },
      created_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });

    await queryInterface.sequelize.query(
      "ALTER TABLE user_loan ADD COLUMN total_balance DECIMAL(12,2) GENERATED ALWAYS AS (total_amount - total_paid) STORED;"
    );
  },
  async down(queryInterface) {
    await queryInterface.dropTable('user_loan');
  }
};