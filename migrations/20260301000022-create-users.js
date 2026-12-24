'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('users', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      role_id: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'roles', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      name: { type: Sequelize.STRING(255), allowNull: false },
      email: { type: Sequelize.STRING(255), allowNull: false, unique: true },
      password: { type: Sequelize.STRING(255), allowNull: false },
      phone: { type: Sequelize.STRING(50), allowNull: true },
      salary: { type: Sequelize.DECIMAL(10, 2), allowNull: true },
      loan: { type: Sequelize.DECIMAL(10, 2), allowNull: true },
      cnic: { type: Sequelize.STRING(20), allowNull: true },
      status: { type: Sequelize.STRING(20), allowNull: true },
      notes: { type: Sequelize.STRING(250), allowNull: true },
      profile_picture: { type: Sequelize.STRING(255), allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });
    await queryInterface.addIndex('users', ['shop_id']);
    await queryInterface.addIndex('users', ['status']);
  },
  async down(queryInterface) {
    await queryInterface.dropTable('users');
  }
};