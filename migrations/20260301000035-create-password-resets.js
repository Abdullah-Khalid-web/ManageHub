'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('password_resets', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      email: { type: Sequelize.STRING(255), allowNull: false },
      token: { type: Sequelize.STRING(255), allowNull: false },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      used: { type: Sequelize.BOOLEAN, defaultValue: false },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addIndex('password_resets', ['token']);
    await queryInterface.addIndex('password_resets', ['email']);
  },
  async down(queryInterface) {
    await queryInterface.dropTable('password_resets');
  }
};