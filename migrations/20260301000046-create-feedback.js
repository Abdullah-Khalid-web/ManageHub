'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('feedback', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      user_id: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      subject: { type: Sequelize.STRING(255), allowNull: false },
      message: { type: Sequelize.TEXT, allowNull: false },
      rating: { type: Sequelize.INTEGER, allowNull: true },
      status: { type: Sequelize.ENUM('new', 'read', 'replied', 'resolved'), defaultValue: 'new' },
      admin_notes: { type: Sequelize.TEXT, allowNull: true },
      admin_reply: { type: Sequelize.TEXT, allowNull: true },
      replied_at: { type: Sequelize.DATE, allowNull: true },
      replied_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      show_on_website: { type: Sequelize.BOOLEAN, defaultValue: false },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable('feedback');
  }
};