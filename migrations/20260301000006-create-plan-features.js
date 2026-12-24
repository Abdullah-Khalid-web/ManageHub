'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('plan_features', {
      id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      plan_id: {
        type: Sequelize.BIGINT.UNSIGNED, allowNull: false,
        references: { model: 'plans', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      module_id: {
        type: Sequelize.BIGINT.UNSIGNED, allowNull: false,
        references: { model: 'modules', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true }
    });
    await queryInterface.addConstraint('plan_features', {
      fields: ['plan_id', 'module_id'], type: 'unique', name: 'uq_plan_module'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('plan_features');
  }
};