'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // Adding the is_sellable column to raw_materials table
    await queryInterface.addColumn('raw_materials', 'is_sellable', {
      type: Sequelize.TINYINT(1),
      allowNull: true,
      defaultValue: 0,
      after: 'expiry_tracking' // Optional: places the column at a specific position in MySQL
    });
  },

  async down(queryInterface, Sequelize) {
    // Reverting the changes if we need to rollback
    await queryInterface.removeColumn('raw_materials', 'is_sellable');
  }
};