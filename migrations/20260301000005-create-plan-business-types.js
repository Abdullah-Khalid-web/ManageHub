'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('plan_business_types', {
      id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      plan_id: {
        type: Sequelize.BIGINT.UNSIGNED, allowNull: false,
        references: { model: 'plans', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      business_type_id: {
        type: Sequelize.BIGINT.UNSIGNED, allowNull: false,
        references: { model: 'business_types', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      }
    });
    await queryInterface.addConstraint('plan_business_types', {
      fields: ['plan_id', 'business_type_id'],
      type: 'unique', name: 'uq_plan_bt'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('plan_business_types');
  }
};