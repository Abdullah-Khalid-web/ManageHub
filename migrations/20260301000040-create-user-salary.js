'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('user_salary', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      user_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      amount: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      bonus: { type: Sequelize.DECIMAL(10, 2), defaultValue: 0 },
      fine: { type: Sequelize.DECIMAL(10, 2), defaultValue: 0 },
      month: { type: Sequelize.STRING(7), allowNull: false },
      paid_on: { type: Sequelize.DATEONLY, allowNull: true },
      status: { type: Sequelize.ENUM('paid', 'pending'), defaultValue: 'pending' },
      notes: { type: Sequelize.TEXT, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: true }
    });

    await queryInterface.sequelize.query(
      "ALTER TABLE user_salary ADD COLUMN net_amount DECIMAL(12,2) GENERATED ALWAYS AS (amount + bonus - fine) STORED;"
    );
  },
  async down(queryInterface) {
    await queryInterface.dropTable('user_salary');
  }
};