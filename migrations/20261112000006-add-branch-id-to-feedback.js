// migrations/20261112000006-add-branch-id-to-feedback.js
'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // feedback table mein branch link
    await queryInterface.addColumn('feedback', 'branch_id', {
      type: Sequelize.CHAR(36).BINARY,
      allowNull: true,
      after: 'shop_id',
    });

    // Purani feedback rows ko author ke home_branch_id se backfill karo
    await queryInterface.sequelize.query(`
      UPDATE feedback f
      INNER JOIN users u ON f.user_id = u.id
      SET f.branch_id = u.home_branch_id
      WHERE f.branch_id IS NULL
        AND u.home_branch_id IS NOT NULL
    `);

    // Fast filtering ke liye index
    await queryInterface.addIndex('feedback', ['branch_id'], {
      name: 'feedback_branch_id',
    });

    // FK → branches (branch delete par NULL ho jaye)
    await queryInterface.addConstraint('feedback', {
      fields: ['branch_id'],
      type: 'foreign key',
      name: 'fk_feedback_branch',
      references: { table: 'branches', field: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
  },

  down: async (queryInterface) => {
    await queryInterface.removeConstraint('feedback', 'fk_feedback_branch');
    await queryInterface.removeIndex('feedback', 'feedback_branch_id');
    await queryInterface.removeColumn('feedback', 'branch_id');
  },
};