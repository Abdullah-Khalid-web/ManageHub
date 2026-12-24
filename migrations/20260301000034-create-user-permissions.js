'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('user_permissions', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      user_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      permission_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'permissions', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addConstraint('user_permissions', {
      fields: ['user_id', 'permission_id'], type: 'unique', name: 'unique_user_permission'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('user_permissions');
  }
};