// migrations/20261116000001-add-email-to-branches.js
'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // branches table mein email column add karo
    await queryInterface.addColumn('branches', 'email', {
      type: Sequelize.STRING(255),
      allowNull: true,
      after: 'phone',
    });

    // Optional: index for faster lookup by email (useful for branch login/notifications)
    await queryInterface.addIndex('branches', ['email'], {
      name: 'branches_email',
    });
  },

  down: async (queryInterface) => {
    await queryInterface.removeIndex('branches', 'branches_email');
    await queryInterface.removeColumn('branches', 'email');
  },
};