'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    const { QueryTypes } = Sequelize;

    // 1) Create the Branches module (idempotent)
    await queryInterface.sequelize.query(
      `INSERT IGNORE INTO modules (name, slug, description, is_active, created_at, updated_at)
       VALUES ('Branches', 'branches', 'Multi-branch management', 1, NOW(), NOW())`,
      { type: QueryTypes.INSERT }
    );

    const [module] = await queryInterface.sequelize.query(
      `SELECT id FROM modules WHERE slug = 'branches' LIMIT 1`,
      { type: QueryTypes.SELECT }
    );
    if (!module) throw new Error('Failed to create/select branches module');

    // 2) Enable for ALL business types
    const businessTypes = await queryInterface.sequelize.query(
      `SELECT id FROM business_types`, { type: QueryTypes.SELECT }
    );

    if (businessTypes.length > 0) {
      const btValues = businessTypes.map(() => '(?, ?, NOW())').join(', ');
      const btReplacements = businessTypes.flatMap(bt => [bt.id, module.id]);
      await queryInterface.sequelize.query(
        `INSERT IGNORE INTO business_type_modules (business_type_id, module_id, created_at)
         VALUES ${btValues}`,
        { replacements: btReplacements, type: QueryTypes.INSERT }
      );
    }

    // 3) Enable module in ALL plans (1, 2, 3) — plan_limits handles the
    //    actual branch COUNT limit (1 / 2 / 3), the module just needs to be on.
    await queryInterface.sequelize.query(
      `INSERT IGNORE INTO plan_features (plan_id, module_id, enabled)
       VALUES (1, ?, 1), (2, ?, 1), (3, ?, 1)`,
      { replacements: [module.id, module.id, module.id], type: QueryTypes.INSERT }
    );
  },

  async down(queryInterface, Sequelize) {
    const { QueryTypes } = Sequelize;

    const [module] = await queryInterface.sequelize.query(
      `SELECT id FROM modules WHERE slug = 'branches' LIMIT 1`,
      { type: QueryTypes.SELECT }
    );
    if (!module) return;

    await queryInterface.sequelize.query(
      `DELETE FROM plan_features WHERE module_id = ?`,
      { replacements: [module.id], type: QueryTypes.DELETE }
    );
    await queryInterface.sequelize.query(
      `DELETE FROM business_type_modules WHERE module_id = ?`,
      { replacements: [module.id], type: QueryTypes.DELETE }
    );
    await queryInterface.sequelize.query(
      `DELETE FROM modules WHERE id = ?`,
      { replacements: [module.id], type: QueryTypes.DELETE }
    );
  }
};