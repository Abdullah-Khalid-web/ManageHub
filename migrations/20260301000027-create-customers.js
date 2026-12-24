'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('customers', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      name: { type: Sequelize.STRING(255), allowNull: false },
      phone: { type: Sequelize.STRING(50), allowNull: true },
      email: { type: Sequelize.STRING(255), allowNull: true },
      address: { type: Sequelize.TEXT, allowNull: true },
      type: { type: Sequelize.ENUM('regular', 'wholesale', 'corporate', 'vip'), defaultValue: 'regular' },
      city: { type: Sequelize.STRING(100), allowNull: true },
      country: { type: Sequelize.STRING(100), defaultValue: 'Pakistan' },
      notes: { type: Sequelize.TEXT, allowNull: true },
      reference: { type: Sequelize.STRING(255), allowNull: true },
      discount: { type: Sequelize.DECIMAL(5, 2), defaultValue: 0 },
      credit_limit: { type: Sequelize.DECIMAL(12, 2), defaultValue: 0 },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });
    await queryInterface.addConstraint('customers', {
      fields: ['shop_id', 'phone'], type: 'unique', name: 'unique_phone_per_shop'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('customers');
  }
};