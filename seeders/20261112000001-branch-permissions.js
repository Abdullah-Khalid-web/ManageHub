'use strict';

const { v4: uuidv4 } = require('uuid');

const BRANCH_PERMISSIONS = [
  { name: 'View Branches',       slug: 'branches.view',   description: 'View branch list and details',         module: 'branches' },
  { name: 'Create Branch',       slug: 'branches.create', description: 'Add new branches',                     module: 'branches' },
  { name: 'Edit Branch',         slug: 'branches.edit',   description: 'Edit branch details',                  module: 'branches' },
  { name: 'Delete Branch',       slug: 'branches.delete', description: 'Delete branches',                      module: 'branches' },
  { name: 'Switch Branch',       slug: 'branches.switch', description: 'Switch current working branch',        module: 'branches' },
  { name: 'Access All Branches', slug: 'branches.all',    description: 'Bypass pivot — see all shop branches', module: 'branches' }
];

module.exports = {
  async up(queryInterface, Sequelize) {
    const { QueryTypes } = Sequelize;

    // 1) Insert permissions (INSERT IGNORE = idempotent)
    const rows = BRANCH_PERMISSIONS.map(p => ({
      id: uuidv4(),
      name: p.name,
      slug: p.slug,
      description: p.description,
      module: p.module,
      status: 'active',
      created_at: new Date(),
      updated_at: new Date()
    }));

    await queryInterface.sequelize.query(
      `INSERT IGNORE INTO permissions (id, name, slug, description, module, status, created_at, updated_at)
       VALUES ${rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      {
        replacements: rows.flatMap(r => [
          r.id, r.name, r.slug, r.description, r.module, r.status, r.created_at, r.updated_at
        ]),
        type: QueryTypes.INSERT
      }
    );

    // 2) Assign ALL branch permissions to Super Admin + Admin in ONE bulk insert
    const superAdminRoleId = '3f02303f-3f25-113f-3f3f-3f65163f5b3f';
    const adminRoleId      = '3f026c5c-3f25-113f-3f3f-3f65163f5b3f';

    const perms = await queryInterface.sequelize.query(
      `SELECT id FROM permissions WHERE module = 'branches'`,
      { type: QueryTypes.SELECT }
    );

    if (perms.length === 0) return;

    const rpValues = [];
    const rpReplacements = [];
    for (const roleId of [superAdminRoleId, adminRoleId]) {
      for (const perm of perms) {
        rpValues.push('(?, ?, ?, NOW())');
        rpReplacements.push(uuidv4(), roleId, perm.id);
      }
    }

    await queryInterface.sequelize.query(
      `INSERT IGNORE INTO role_permissions (id, role_id, permission_id, created_at)
       VALUES ${rpValues.join(', ')}`,
      { replacements: rpReplacements, type: QueryTypes.INSERT }
    );
  },

  async down(queryInterface, Sequelize) {
    const { QueryTypes } = Sequelize;

    await queryInterface.sequelize.query(
      `DELETE rp FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       WHERE p.module = 'branches'`,
      { type: QueryTypes.DELETE }
    );

    await queryInterface.sequelize.query(
      `DELETE FROM permissions WHERE module = 'branches'`,
      { type: QueryTypes.DELETE }
    );
  }
};