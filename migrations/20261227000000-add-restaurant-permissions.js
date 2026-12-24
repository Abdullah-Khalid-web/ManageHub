'use strict';

const RESTAURANT_PERMISSIONS = [
  { id: 'e9500000-0000-4000-8000-000000000001', name: 'View Restaurant Orders', slug: 'restaurant.orders.view', description: 'View restaurant orders and tables', module: 'restaurant' },
  { id: 'e9500000-0000-4000-8000-000000000002', name: 'Create Restaurant Orders', slug: 'restaurant.orders.create', description: 'Create restaurant POS orders', module: 'restaurant' },
  { id: 'e9500000-0000-4000-8000-000000000003', name: 'Manage Restaurant Kitchen', slug: 'restaurant.kitchen.manage', description: 'Update restaurant kitchen order statuses', module: 'restaurant' },
  { id: 'e9500000-0000-4000-8000-000000000004', name: 'Manage Restaurant Tables', slug: 'restaurant.tables.manage', description: 'Create and manage restaurant tables', module: 'restaurant' },
  { id: 'e9500000-0000-4000-8000-000000000005', name: 'Manage Restaurant Menu', slug: 'restaurant.menu.manage', description: 'Manage restaurant menu categories, items, and recipes', module: 'restaurant' },
  { id: 'e9500000-0000-4000-8000-000000000006', name: 'Manage Restaurant Payments', slug: 'restaurant.payments.manage', description: 'Collect payments for restaurant orders', module: 'restaurant' },
  { id: 'e9500000-0000-4000-8000-000000000007', name: 'Manage Restaurant Shifts', slug: 'restaurant.shifts.manage', description: 'Open and close restaurant cash shifts', module: 'restaurant' },
  { id: 'e9500000-0000-4000-8000-000000000008', name: 'View Restaurant Reports', slug: 'restaurant.reports.view', description: 'View restaurant sales reports', module: 'restaurant' },
];

module.exports = {
  async up(queryInterface, Sequelize) {
    const rows = RESTAURANT_PERMISSIONS.map((permission) => ({
      ...permission,
      status: 'active',
      created_at: new Date(),
      updated_at: new Date(),
    }));

    await queryInterface.sequelize.query(
      `INSERT IGNORE INTO permissions
       (id, name, slug, description, module, status, created_at, updated_at)
       VALUES ${rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      {
        replacements: rows.flatMap((row) => [
          row.id,
          row.name,
          row.slug,
          row.description,
          row.module,
          row.status,
          row.created_at,
          row.updated_at,
        ]),
        type: Sequelize.QueryTypes.INSERT,
      }
    );
  },

  async down(queryInterface, Sequelize) {
    const ids = RESTAURANT_PERMISSIONS.map((permission) => permission.id);
    const placeholders = ids.map(() => '?').join(', ');

    await queryInterface.sequelize.query(
      `DELETE rp FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       WHERE p.id IN (${placeholders})`,
      { replacements: ids, type: Sequelize.QueryTypes.DELETE }
    );
    await queryInterface.sequelize.query(
      `DELETE up FROM user_permissions up
       JOIN permissions p ON p.id = up.permission_id
       WHERE p.id IN (${placeholders})`,
      { replacements: ids, type: Sequelize.QueryTypes.DELETE }
    );
    await queryInterface.sequelize.query(
      `DELETE FROM permissions WHERE id IN (${placeholders})`,
      { replacements: ids, type: Sequelize.QueryTypes.DELETE }
    );
  },
};
