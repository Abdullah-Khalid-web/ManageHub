'use strict';

const SCOPED_TABLES = [
  'products',
  'inventory',
  'bills',
  'bill_items',
  'stock_in',
  'customers',
  'suppliers',
  'expenses',
  'cash_register',
  'user_cash_submission',
  'user_salary',
  'user_loan',
  'raw_materials',
  'raw_material_stock_movements',
  'ingredients'
];

async function safeQuery(qi, sql) {
  try {
    await qi.sequelize.query(sql);
  } catch (e) {
    const code = e.original?.errno;
    // ignore: duplicate column/key/FK, or "can't drop — doesn't exist"
    if ([1060, 1061, 1091, 1826].includes(code)) return;
    throw e;
  }
}

module.exports = {
  async up(queryInterface) {
    for (const table of SCOPED_TABLES) {
      // 1) column with EXACT collation of branches.id
      await safeQuery(queryInterface, `
        ALTER TABLE \`${table}\`
          ADD COLUMN \`branch_id\`
            char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL
            AFTER \`shop_id\`;
      `);

      // 2) index
      await safeQuery(queryInterface, `
        ALTER TABLE \`${table}\`
          ADD INDEX \`${table}_branch_id\` (\`branch_id\`);
      `);

      // 3) foreign key
      await safeQuery(queryInterface, `
        ALTER TABLE \`${table}\`
          ADD CONSTRAINT \`fk_${table}_branch\`
            FOREIGN KEY (\`branch_id\`) REFERENCES \`branches\` (\`id\`)
            ON DELETE SET NULL ON UPDATE CASCADE;
      `);
    }
  },

  async down(queryInterface) {
    for (const table of SCOPED_TABLES) {
      await safeQuery(queryInterface, `
        ALTER TABLE \`${table}\` DROP FOREIGN KEY \`fk_${table}_branch\`;
      `);
      await safeQuery(queryInterface, `
        ALTER TABLE \`${table}\` DROP INDEX \`${table}_branch_id\`;
      `);
      await safeQuery(queryInterface, `
        ALTER TABLE \`${table}\` DROP COLUMN \`branch_id\`;
      `);
    }
  }
};