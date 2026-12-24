'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('tenant_feature_overrides', {
      id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      module_id: {
        type: Sequelize.BIGINT.UNSIGNED, allowNull: false,
        references: { model: 'modules', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      reason: { type: Sequelize.STRING(255), allowNull: true },
      admin_id: { type: Sequelize.DataTypes.UUID, allowNull: true },
      expires_at: { type: Sequelize.DATE, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addConstraint('tenant_feature_overrides', {
      fields: ['shop_id', 'module_id'], type: 'unique', name: 'uq_shop_module'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('tenant_feature_overrides');
  }
};