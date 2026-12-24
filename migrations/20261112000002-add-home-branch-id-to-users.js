'use strict';

module.exports = {
  async up(queryInterface) {
    // 1) Add the column with the exact same definition as branches.id
    await queryInterface.sequelize.query(`
      ALTER TABLE \`users\`
        ADD COLUMN \`home_branch_id\`
          char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL
          AFTER \`shop_id\`;
    `);

    // 2) Add the index
    await queryInterface.sequelize.query(`
      ALTER TABLE \`users\`
        ADD INDEX \`users_home_branch_id\` (\`home_branch_id\`);
    `);

    // 3) Add the foreign key
    await queryInterface.sequelize.query(`
      ALTER TABLE \`users\`
        ADD CONSTRAINT \`fk_users_home_branch\`
          FOREIGN KEY (\`home_branch_id\`) REFERENCES \`branches\` (\`id\`)
          ON DELETE SET NULL ON UPDATE CASCADE;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE \`users\` DROP FOREIGN KEY \`fk_users_home_branch\`;
    `);
    await queryInterface.sequelize.query(`
      ALTER TABLE \`users\` DROP INDEX \`users_home_branch_id\`;
    `);
    await queryInterface.sequelize.query(`
      ALTER TABLE \`users\` DROP COLUMN \`home_branch_id\`;
    `);
  }
};