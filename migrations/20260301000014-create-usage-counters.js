'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('usage_counters', {
      id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      counter_key: { type: Sequelize.STRING(100), allowNull: false },
      used_value: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });
    await queryInterface.addConstraint('usage_counters', {
      fields: ['shop_id', 'counter_key'], type: 'unique', name: 'uq_shop_counter'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('usage_counters');
  }
};