'use strict';
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

module.exports = {
  up: async (queryInterface, Sequelize) => {
    try {
      // 1. Super Admin ka role dhundo
      const [roles] = await queryInterface.sequelize.query(
        `SELECT id FROM roles WHERE role_name = 'Super Admin' LIMIT 1`
      );

      if (!roles.length) {
        console.log('❌ Super Admin role not found. Please run the roles seeder first.');
        return;
      }

      const superAdminRoleId = roles[0].id;

      // 2. Check karo ke pehle se super admin majood hai ya nahi
      const [existingUser] = await queryInterface.sequelize.query(
        `SELECT id FROM users WHERE email = 'admin@managehub.com' LIMIT 1`
      );

      if (existingUser.length > 0) {
        console.log('⚠️ Super Admin user already exists. Skipping...');
        return;
      }

      // 3. Password hash karo
      const hashedPassword = await bcrypt.hash('admin123', 10);
      const adminId = crypto.randomUUID();

      // 4. Insert Super Admin (bina shop_id ke)
      await queryInterface.sequelize.query(
        `INSERT INTO users (id, shop_id, role_id, name, email, password, status, created_at, updated_at)
         VALUES (?, NULL, ?, 'Super Admin', 'admin@managehub.com', ?, 'active', NOW(), NOW())`,
        { 
          replacements: [adminId, superAdminRoleId, hashedPassword],
          type: Sequelize.QueryTypes.INSERT
        }
      );


    } catch (err) {
      console.error('❌ Failed to seed Super Admin:', err.message);
    }
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.sequelize.query(
      `DELETE FROM users WHERE email = 'admin@managehub.com'`
    );
  }
};