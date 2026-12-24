'use strict';

const { v4: uuidv4 } = require('uuid');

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

module.exports = {
  async up(queryInterface, Sequelize) {
    const { QueryTypes } = Sequelize;

    // 1) Find shops without any branch
    const shopsWithoutBranch = await queryInterface.sequelize.query(
      `SELECT s.id, s.name, s.address, s.phone, s.owner_id
       FROM shops s
       WHERE NOT EXISTS (SELECT 1 FROM branches b WHERE b.shop_id = s.id)`,
      { type: QueryTypes.SELECT }
    );

    // 2) Create Main branch + attach owner to pivot for each
    for (const shop of shopsWithoutBranch) {
      const branchId = uuidv4();

      await queryInterface.bulkInsert('branches', [{
        id: branchId,
        shop_id: shop.id,
        name: `${shop.name} - Main`,
        address: shop.address,
        phone: shop.phone,
        is_main: 1,
        status: 'active',
        created_at: new Date(),
        updated_at: new Date()
      }]);

      if (shop.owner_id) {
        await queryInterface.bulkInsert('branch_has_users', [{
          id: uuidv4(),
          branch_id: branchId,
          user_id: shop.owner_id,
          is_primary: true,
          created_at: new Date(),
          updated_at: new Date()
        }]);

        await queryInterface.sequelize.query(
          `UPDATE users SET home_branch_id = :branchId WHERE id = :userId`,
          {
            replacements: { branchId, userId: shop.owner_id },
            type: QueryTypes.UPDATE
          }
        );
      }
    }

    // 3) Backfill branch_id for every scoped table using the shop's main branch
    for (const table of SCOPED_TABLES) {
      await queryInterface.sequelize.query(
        `UPDATE \`${table}\` t
         JOIN branches b
           ON b.shop_id = t.shop_id AND b.is_main = 1
         SET t.branch_id = b.id
         WHERE t.branch_id IS NULL`,
        { type: QueryTypes.UPDATE }
      );
    }

    // 4) Also attach existing non-owner users to their shop's main branch
    await queryInterface.sequelize.query(
      `INSERT IGNORE INTO branch_has_users (id, branch_id, user_id, is_primary, created_at, updated_at)
       SELECT UUID(), b.id, u.id, 0, NOW(), NOW()
       FROM users u
       JOIN branches b ON b.shop_id = u.shop_id AND b.is_main = 1
       WHERE u.shop_id IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM branch_has_users bu
           WHERE bu.user_id = u.id AND bu.branch_id = b.id
         )`,
      { type: QueryTypes.INSERT }
    );

    // 5) Fix usage_counters.branches for shops that now have a branch
    await queryInterface.sequelize.query(
      `UPDATE usage_counters uc
       SET uc.used_value = (
         SELECT COUNT(*) FROM branches b WHERE b.shop_id = uc.shop_id
       ),
       uc.updated_at = NOW()
       WHERE uc.counter_key = 'branches'`,
      { type: QueryTypes.UPDATE }
    );

    // 6) Insert usage_counter rows for shops that don't have a 'branches' row yet
    await queryInterface.sequelize.query(
      `INSERT INTO usage_counters (id, shop_id, counter_key, used_value, updated_at)
       SELECT UUID(), s.id, 'branches',
              (SELECT COUNT(*) FROM branches b WHERE b.shop_id = s.id),
              NOW()
       FROM shops s
       WHERE NOT EXISTS (
         SELECT 1 FROM usage_counters uc
         WHERE uc.shop_id = s.id AND uc.counter_key = 'branches'
       )`,
      { type: QueryTypes.INSERT }
    );
  },

  async down(queryInterface, Sequelize) {
    const { QueryTypes } = Sequelize;

    // Clear branch_id on all scoped tables
    for (const table of SCOPED_TABLES) {
      await queryInterface.sequelize.query(
        `UPDATE \`${table}\` SET branch_id = NULL`,
        { type: QueryTypes.UPDATE }
      );
    }

    // Remove home_branch_id on users
    await queryInterface.sequelize.query(
      `UPDATE users SET home_branch_id = NULL`,
      { type: QueryTypes.UPDATE }
    );

    // Clear the pivot
    await queryInterface.sequelize.query(
      `DELETE FROM branch_has_users`,
      { type: QueryTypes.DELETE }
    );

    // (We do not delete branches — safe rollback that leaves data intact)
  }
};