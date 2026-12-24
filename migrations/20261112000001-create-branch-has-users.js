'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // 1) Create the table with columns ONLY (no FKs yet)
    await queryInterface.sequelize.query(`
      CREATE TABLE \`branch_has_users\` (
        \`id\` char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
        \`branch_id\` char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
        \`user_id\` char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
        \`is_primary\` tinyint(1) NOT NULL DEFAULT 0,
        \`created_at\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`unique_branch_user\` (\`branch_id\`, \`user_id\`),
        KEY \`branch_has_users_user_id\` (\`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
    `);

    // 2) Add foreign keys explicitly — child columns already match parents
    await queryInterface.sequelize.query(`
      ALTER TABLE \`branch_has_users\`
        ADD CONSTRAINT \`fk_bhu_branch\`
          FOREIGN KEY (\`branch_id\`) REFERENCES \`branches\` (\`id\`)
          ON DELETE CASCADE ON UPDATE CASCADE,
        ADD CONSTRAINT \`fk_bhu_user\`
          FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`)
          ON DELETE CASCADE ON UPDATE CASCADE;
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('branch_has_users');
  }
};