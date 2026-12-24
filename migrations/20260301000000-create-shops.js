'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('shops', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      name: { type: Sequelize.STRING(255), allowNull: false },
      business_type_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true }, // FK added later
      email: { type: Sequelize.STRING(255), allowNull: false },
      phone: { type: Sequelize.STRING(50), allowNull: true },
      address: { type: Sequelize.TEXT, allowNull: true },
      logo: { type: Sequelize.STRING(255), allowNull: true },
      currency: { type: Sequelize.STRING(10), allowNull: true },
      primary_color: { type: Sequelize.STRING(50), allowNull: true },
      secondary_color: { type: Sequelize.STRING(255), allowNull: false },
      status: { type: Sequelize.STRING(20), allowNull: true },
      country: { type: Sequelize.STRING(100), allowNull: true },
      city: { type: Sequelize.STRING(100), allowNull: true },
      trial_used: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      suspended_reason: { type: Sequelize.STRING(255), allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('shops');
  }
};