'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // Check karo ke pehle se toh nahi hain
    const [existingRoles] = await queryInterface.sequelize.query(
      `SELECT role_name FROM roles WHERE role_name IN ('Super Admin', 'Admin')`
    );
    
    if (existingRoles.length > 0) {
      console.log('⚠️ Roles already exist. Skipping...');
      return;
    }

    await queryInterface.bulkInsert('roles', [
      {
        id: Sequelize.literal('UUID_TO_BIN(UUID())'),
        role_name: 'Super Admin',
        description: 'System owner with unrestricted access to all modules and settings.',
        status: 'active',
        created_at: new Date(),
        updated_at: new Date()
      },
      {
        id: Sequelize.literal('UUID_TO_BIN(UUID())'),
        role_name: 'Admin', // Ye tumhara "Shop Owner" hai
        description: 'Business owner with full access to their specific shop.',
        status: 'active',
        created_at: new Date(),
        updated_at: new Date()
      }
    ]);

    console.log('✅ Roles seeded successfully.');
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.bulkDelete('roles', { role_name: ['Super Admin', 'Admin'] });
  }
};