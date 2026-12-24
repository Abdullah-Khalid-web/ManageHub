'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('plan_limits', {
      id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      plan_id: {
        type: Sequelize.BIGINT.UNSIGNED, allowNull: false,
        references: { model: 'plans', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      limit_key: { type: Sequelize.STRING(100), allowNull: false },
      limit_value: { type: Sequelize.BIGINT, allowNull: false }
    });
    await queryInterface.addConstraint('plan_limits', {
      fields: ['plan_id', 'limit_key'], type: 'unique', name: 'uq_plan_limit'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('plan_limits');
  }
};