'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // 1. Get Role IDs
    const [roles] = await queryInterface.sequelize.query(
      `SELECT BIN_TO_UUID(id) as id_str, id, role_name FROM roles WHERE role_name IN ('Super Admin', 'Admin')`
    );
    
    const superAdminRole = roles.find(r => r.role_name === 'Super Admin');
    const adminRole = roles.find(r => r.role_name === 'Admin');

    if (!superAdminRole || !adminRole) {
      console.log('⚠️ Roles not found. Please run roles seeder first.');
      return;
    }

    // 2. Get Permission IDs
    const [permissions] = await queryInterface.sequelize.query(
      `SELECT id, slug FROM permissions`
    );

    const rolePermissions = [];

    // 3. Assign ALL permissions to Super Admin
    permissions.forEach(p => {
      rolePermissions.push({
        id: Sequelize.literal('UUID_TO_BIN(UUID())'),
        role_id: superAdminRole.id,
        permission_id: p.id,
        created_at: new Date()
      });
    });

    // 4. Assign specific permissions to Admin (Shop Owner)
    // Admin gets everything EXCEPT system-level or SaaS admin-level things.
    const superAdminOnlySlugs = [
      'shops.create', 'shops.delete', 'shops.suspend', 'shops.view',
      'subscriptions.manage', 'plans.manage',
      'backups.view', 'backups.create', 'backups.restore', 'backups.delete',
      'system.logs', 'system.settings',
      'admin_actions.view', 'admin_actions.perform',
      'roles.create', 'roles.delete', 'roles.edit',
      'users.roles', // Only super admin can change roles
    ];

    permissions.forEach(p => {
      if (!superAdminOnlySlugs.includes(p.slug)) {
        rolePermissions.push({
          id: Sequelize.literal('UUID_TO_BIN(UUID())'),
          role_id: adminRole.id,
          permission_id: p.id,
          created_at: new Date()
        });
      }
    });

    // Insert into role_permissions (using INSERT IGNORE to avoid duplicates)
    // Sequelize bulkInsert doesn't support INSERT IGNORE directly, so we'll do a raw query
    if (rolePermissions.length > 0) {
      const values = rolePermissions.map(rp => 
        `(UUID_TO_BIN(UUID()), '${rp.role_id.toString('hex')}', '${rp.permission_id.toString('hex')}', NOW())`
      ).join(',');

      // Convert hex back to binary format for SQL
      // Wait, this is tricky. Let's use raw SQL with a loop.
      
      for (const rp of rolePermissions) {
        await queryInterface.sequelize.query(
          `INSERT IGNORE INTO role_permissions (id, role_id, permission_id, created_at) 
           VALUES (UUID_TO_BIN(UUID()), ?, ?, NOW())`,
          {
            replacements: [rp.role_id, rp.permission_id],
            type: Sequelize.QueryTypes.INSERT
          }
        );
      }
    }

    console.log('✅ Role Permissions mapped successfully.');
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.bulkDelete('role_permissions', null, {});
  }
};