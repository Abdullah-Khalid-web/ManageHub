'use strict';
const { v4: uuidv4 } = require('uuid'); // Agar uuid package install nahi hai to npm i uuid karlo

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // Check if data exists
    const [existingBT] = await queryInterface.sequelize.query(`SELECT id FROM business_types LIMIT 1`);
    if (existingBT.length > 0) {
      console.log('⚠️ Business Types already exist. Skipping...');
      return;
    }

    // 1. Insert Business Types
    await queryInterface.bulkInsert('business_types', [
      { id: 1, name: 'Retail', slug: 'retail', description: 'Retail shops and stores', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 2, name: 'Restaurant', slug: 'restaurant', description: 'Restaurants and cafes', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 3, name: 'Clinic', slug: 'clinic', description: 'Medical clinics and pharmacies', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 4, name: 'Tailor', slug: 'tailor', description: 'Tailoring and fashion businesses', is_active: 1, created_at: new Date(), updated_at: new Date() }
    ]);

    // 2. Insert Modules
    await queryInterface.bulkInsert('modules', [
      { id: 1, name: 'Inventory', slug: 'inventory', description: 'Stock and product management', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 2, name: 'POS', slug: 'pos', description: 'Point of Sale and Billing', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 3, name: 'Suppliers', slug: 'suppliers', description: 'Supplier and purchase management', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 4, name: 'Kitchen', slug: 'kitchen', description: 'Kitchen order management', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 5, name: 'Tables', slug: 'tables', description: 'Table and dine-in management', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 6, name: 'Patients', slug: 'patients', description: 'Patient records management', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 7, name: 'Appointments', slug: 'appointments', description: 'Clinic appointments', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { id: 8, name: 'Measurements', slug: 'measurements', description: 'Tailor measurements', is_active: 1, created_at: new Date(), updated_at: new Date() }
    ]);

    // 3. Map Business Types to Modules
    const btModules = [
      // Retail (1) -> Inventory (1), POS (2), Suppliers (3)
      { business_type_id: 1, module_id: 1 },
      { business_type_id: 1, module_id: 2 },
      { business_type_id: 1, module_id: 3 },
      
      // Restaurant (2) -> Inventory (1), POS (2), Kitchen (4), Tables (5)
      { business_type_id: 2, module_id: 1 },
      { business_type_id: 2, module_id: 2 },
      { business_type_id: 2, module_id: 4 },
      { business_type_id: 2, module_id: 5 },
      
      // Clinic (3) -> Patients (6), Appointments (7)
      { business_type_id: 3, module_id: 6 },
      { business_type_id: 3, module_id: 7 },
      
      // Tailor (4) -> Measurements (8)
      { business_type_id: 4, module_id: 8 }
    ].map(item => ({ ...item, created_at: new Date() }));

    await queryInterface.bulkInsert('business_type_modules', btModules);

    console.log('✅ Business Types & Modules seeded successfully.');
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.bulkDelete('business_type_modules', null, {});
    await queryInterface.bulkDelete('modules', null, {});
    await queryInterface.bulkDelete('business_types', null, {});
  }
};