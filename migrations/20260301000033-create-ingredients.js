'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('ingredients', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      main_product_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'products', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      raw_material_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'raw_materials', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      quantity_required: { type: Sequelize.DECIMAL(10, 3), allowNull: false },
      unit: { type: Sequelize.STRING(50), defaultValue: 'pcs' },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });
    await queryInterface.addConstraint('ingredients', {
      fields: ['main_product_id', 'raw_material_id'], type: 'unique', name: 'unique_product_raw_material'
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('ingredients');
  }
};