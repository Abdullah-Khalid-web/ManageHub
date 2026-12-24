'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('password_reset_tokens', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      user_id: { type: Sequelize.DataTypes.UUID, allowNull: false },
      token_hash: { type: Sequelize.STRING(64), allowNull: false },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      used_at: { type: Sequelize.DATE, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addIndex('password_reset_tokens', ['token_hash']);
    await queryInterface.addIndex('password_reset_tokens', ['user_id']);
  },
  async down(queryInterface) {
    await queryInterface.dropTable('password_reset_tokens');
  }
};