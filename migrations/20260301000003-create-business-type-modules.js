'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('business_type_modules', {
      id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      business_type_id: {
        type: Sequelize.BIGINT.UNSIGNED, allowNull: false,
        references: { model: 'business_types', key: 'id' },
        onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      module_id: {
        type: Sequelize.BIGINT.UNSIGNED, allowNull: false,
        references: { model: 'modules', key: 'id' },
        onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addConstraint('business_type_modules', {
      fields: ['business_type_id', 'module_id'],
      type: 'unique', name: 'uq_bt_module'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('business_type_modules');
  }
};