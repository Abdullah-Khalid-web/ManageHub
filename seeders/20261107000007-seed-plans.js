'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // Check karo ke pehle se plans exist toh nahi karte
    const [existingPlans] = await queryInterface.sequelize.query(`SELECT id FROM plans LIMIT 1`);
    if (existingPlans.length > 0) {
      console.log('⚠️ Plans already exist. Skipping...');
      return;
    }

    // ==========================================
    // 1. INSERT PLANS
    // ==========================================
    await queryInterface.bulkInsert('plans', [
      { 
        id: 1, 
        name: 'Starter', 
        slug: 'starter', 
        description: 'Perfect for small shops just getting started.', 
        billing_cycle: 'monthly', 
        price: 1500.00, 
        trial_days: 14, 
        is_active: 1, 
        sort_order: 1, 
        created_at: new Date(), 
        updated_at: new Date() 
      },
      { 
        id: 2, 
        name: 'Professional', 
        slug: 'professional', 
        description: 'Best for growing businesses needing advanced features.', 
        billing_cycle: 'monthly', 
        price: 3500.00, 
        trial_days: 14, 
        is_active: 1, 
        sort_order: 2, 
        created_at: new Date(), 
        updated_at: new Date() 
      },
      { 
        id: 3, 
        name: 'Business', 
        slug: 'business', 
        description: 'For large businesses with multiple branches and complex needs.', 
        billing_cycle: 'monthly', 
        price: 7500.00, 
        trial_days: 14, 
        is_active: 1, 
        sort_order: 3, 
        created_at: new Date(), 
        updated_at: new Date() 
      }
    ]);

    // ==========================================
    // 2. MAP PLANS TO BUSINESS TYPES
    // (Sab plans sab business types ke liye available hain)
    // ==========================================
    const planBusinessTypes = [];
    const businessTypes = [1, 2, 3, 4]; // Retail, Restaurant, Clinic, Tailor
    const plans = [1, 2, 3]; // Starter, Professional, Business

    plans.forEach(planId => {
      businessTypes.forEach(btId => {
        planBusinessTypes.push({
          plan_id: planId,
          business_type_id: btId
        });
      });
    });
    await queryInterface.bulkInsert('plan_business_types', planBusinessTypes);

    // ==========================================
    // 3. PLAN FEATURES (Modules mapping)
    // Modules: 1=Inventory, 2=POS, 3=Suppliers, 4=Kitchen, 5=Tables, 6=Patients, 7=Appointments, 8=Measurements
    // ==========================================
    const planFeatures = [
      // Starter: POS, Inventory
      { plan_id: 1, module_id: 1, enabled: 1 }, // Inventory
      { plan_id: 1, module_id: 2, enabled: 1 }, // POS
      
      // Professional: POS, Inventory, Suppliers, Kitchen, Tables, Patients
      { plan_id: 2, module_id: 1, enabled: 1 },
      { plan_id: 2, module_id: 2, enabled: 1 },
      { plan_id: 2, module_id: 3, enabled: 1 },
      { plan_id: 2, module_id: 4, enabled: 1 },
      { plan_id: 2, module_id: 5, enabled: 1 },
      { plan_id: 2, module_id: 6, enabled: 1 },
      
      // Business: All modules enabled
      { plan_id: 3, module_id: 1, enabled: 1 },
      { plan_id: 3, module_id: 2, enabled: 1 },
      { plan_id: 3, module_id: 3, enabled: 1 },
      { plan_id: 3, module_id: 4, enabled: 1 },
      { plan_id: 3, module_id: 5, enabled: 1 },
      { plan_id: 3, module_id: 6, enabled: 1 },
      { plan_id: 3, module_id: 7, enabled: 1 },
      { plan_id: 3, module_id: 8, enabled: 1 }
    ];
    await queryInterface.bulkInsert('plan_features', planFeatures);

    // ==========================================
    // 4. PLAN LIMITS
    // ==========================================
    const planLimits = [
      // Starter Limits
      { plan_id: 1, limit_key: 'users', limit_value: 2 },
      { plan_id: 1, limit_key: 'branches', limit_value: 1 },
      { plan_id: 1, limit_key: 'products', limit_value: 500 },
      
      // Professional Limits
      { plan_id: 2, limit_key: 'users', limit_value: 5 },
      { plan_id: 2, limit_key: 'branches', limit_value: 2 },
      { plan_id: 2, limit_key: 'products', limit_value: 5000 },
      
      // Business Limits (-1 matlab Unlimited)
      { plan_id: 3, limit_key: 'users', limit_value: -1 },
      { plan_id: 3, limit_key: 'branches', limit_value: -1 },
      { plan_id: 3, limit_key: 'products', limit_value: -1 }
    ];
    await queryInterface.bulkInsert('plan_limits', planLimits);

    console.log('✅ 3 Plans, their features, limits, and business type mappings seeded successfully.');
  },

  down: async (queryInterface, Sequelize) => {
    // Delete in reverse order of dependencies
    await queryInterface.bulkDelete('plan_limits', null, {});
    await queryInterface.bulkDelete('plan_features', null, {});
    await queryInterface.bulkDelete('plan_business_types', null, {});
    await queryInterface.bulkDelete('plans', null, {});
  }
};