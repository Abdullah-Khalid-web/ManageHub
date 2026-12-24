'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('suppliers', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      name: { type: Sequelize.STRING(255), allowNull: false },
      contact_person: { type: Sequelize.STRING(255), allowNull: true },
      email: { type: Sequelize.STRING(255), allowNull: true },
      phone: { type: Sequelize.STRING(50), allowNull: true },
      address: { type: Sequelize.TEXT, allowNull: true },
      tax_number: { type: Sequelize.STRING(100), allowNull: true },
      payment_terms: { type: Sequelize.STRING(100), allowNull: true },
      type: { type: Sequelize.ENUM('product', 'raw_material', 'both'), defaultValue: 'both' },
      status: { type: Sequelize.ENUM('active', 'inactive'), defaultValue: 'active' },
      account_number: { type: Sequelize.STRING(50), allowNull: true },
      bank_name: { type: Sequelize.STRING(50), allowNull: true },
      notes: { type: Sequelize.STRING(100), allowNull: true },
      city: { type: Sequelize.STRING(50), allowNull: true },
      country: { type: Sequelize.STRING(50), allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });
    await queryInterface.addIndex('suppliers', ['shop_id']);
  },
  async down(queryInterface) {
    await queryInterface.dropTable('suppliers');
  }
};