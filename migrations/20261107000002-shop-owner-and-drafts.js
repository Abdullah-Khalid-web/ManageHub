// migrations/20261107000002-shop-owner-and-drafts.js
'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // shops table mein owner link + wizard step
    await queryInterface.addColumn('shops', 'owner_id', {
      type: Sequelize.CHAR(36).BINARY, allowNull: true,
    });
    await queryInterface.addColumn('shops', 'setup_step', {
      type: Sequelize.INTEGER, allowNull: false, defaultValue: 1,
    });
    await queryInterface.addColumn('shops', 'setup_completed_at', {
      type: Sequelize.DATE, allowNull: true,
    });

    // Drafts table — agar server par draft rakhna ho (localStorage ka backup)
    await queryInterface.createTable('registration_drafts', {
      id:           { type: Sequelize.CHAR(36).BINARY, primaryKey: true, allowNull: false },
      draft_token:  { type: Sequelize.STRING(64), allowNull: false, unique: true },
      email:        { type: Sequelize.STRING(255), allowNull: true },
      current_step: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      payload:      { type: Sequelize.JSON, allowNull: false },
      expires_at:   { type: Sequelize.DATE, allowNull: false },
      created_at:   { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at:   { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') },
    });
    await queryInterface.addIndex('registration_drafts', ['email'],       { name: 'drafts_email' });
    await queryInterface.addIndex('registration_drafts', ['expires_at'],  { name: 'drafts_expires' });
  },

  down: async (queryInterface) => {
    await queryInterface.dropTable('registration_drafts');
    await queryInterface.removeColumn('shops', 'setup_completed_at');
    await queryInterface.removeColumn('shops', 'setup_step');
    await queryInterface.removeColumn('shops', 'owner_id');
  },
};