'use strict';
const { v4: uuidv4 } = require('uuid');

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // Check if data already exists
    const [existing] = await queryInterface.sequelize.query(`SELECT id FROM permissions LIMIT 1`);
    if (existing.length > 0) {
      console.log('⚠️ Permissions already exist. Skipping...');
      return;
    }

    // Permission list
    const permissions = [
      // Dashboard
      { name: 'View Dashboard', slug: 'dashboard.view', module: 'dashboard', description: 'Access main dashboard' },
      { name: 'View Analytics', slug: 'dashboard.analytics', module: 'dashboard', description: 'View detailed analytics and charts' },
      { name: 'Export Reports', slug: 'dashboard.export', module: 'dashboard', description: 'Export dashboard reports' },
      
      // Shop Management
      { name: 'View Shops', slug: 'shops.view', module: 'shops', description: 'View shop list and details' },
      { name: 'Create Shop', slug: 'shops.create', module: 'shops', description: 'Create new shops/companies' },
      { name: 'Edit Shop', slug: 'shops.edit', module: 'shops', description: 'Edit shop information' },
      { name: 'Delete Shop', slug: 'shops.delete', module: 'shops', description: 'Delete shops' },
      { name: 'Manage Shop Settings', slug: 'shops.settings', module: 'shops', description: 'Configure shop settings' },
      { name: 'Suspend Shop', slug: 'shops.suspend', module: 'shops', description: 'Suspend/activate shops' },
      
      // User Management
      { name: 'View Users', slug: 'users.view', module: 'users', description: 'View user list' },
      { name: 'Create User', slug: 'users.create', module: 'users', description: 'Create new users' },
      { name: 'Edit User', slug: 'users.edit', module: 'users', description: 'Edit user information' },
      { name: 'Delete User', slug: 'users.delete', module: 'users', description: 'Delete users' },
      { name: 'Manage User Roles', slug: 'users.roles', module: 'users', description: 'Assign roles to users' },
      { name: 'View User Salary', slug: 'users.salary.view', module: 'users', description: 'View user salary details' },
      { name: 'Manage User Salary', slug: 'users.salary.manage', module: 'users', description: 'Manage user salaries' },
      { name: 'View User Loans', slug: 'users.loans.view', module: 'users', description: 'View user loans' },
      { name: 'Manage User Loans', slug: 'users.loans.manage', module: 'users', description: 'Manage user loans' },
      
      // Role & Permission
      { name: 'View Roles', slug: 'roles.view', module: 'roles', description: 'View role list' },
      { name: 'Create Role', slug: 'roles.create', module: 'roles', description: 'Create new roles' },
      { name: 'Edit Role', slug: 'roles.edit', module: 'roles', description: 'Edit role information' },
      { name: 'Delete Role', slug: 'roles.delete', module: 'roles', description: 'Delete roles' },
      { name: 'Manage Permissions', slug: 'permissions.manage', module: 'roles', description: 'Assign permissions to roles' },
      
      // Customer Management
      { name: 'View Customers', slug: 'customers.view', module: 'customers', description: 'View customer list' },
      { name: 'Create Customer', slug: 'customers.create', module: 'customers', description: 'Add new customers' },
      { name: 'Edit Customer', slug: 'customers.edit', module: 'customers', description: 'Edit customer details' },
      { name: 'Delete Customer', slug: 'customers.delete', module: 'customers', description: 'Delete customers' },
      { name: 'View Customer Ledger', slug: 'customers.ledger', module: 'customers', description: 'View customer transaction history' },
      { name: 'Manage Customer Credit', slug: 'customers.credit', module: 'customers', description: 'Manage customer credit limits' },
      { name: 'Export Customers', slug: 'customers.export', module: 'customers', description: 'Export customer data' },
      
      // Supplier Management
      { name: 'View Suppliers', slug: 'suppliers.view', module: 'suppliers', description: 'View supplier list' },
      { name: 'Create Supplier', slug: 'suppliers.create', module: 'suppliers', description: 'Add new suppliers' },
      { name: 'Edit Supplier', slug: 'suppliers.edit', module: 'suppliers', description: 'Edit supplier details' },
      { name: 'Delete Supplier', slug: 'suppliers.delete', module: 'suppliers', description: 'Delete suppliers' },
      { name: 'View Supplier Balance', slug: 'suppliers.balance', module: 'suppliers', description: 'View supplier balances' },
      { name: 'Manage Supplier Payments', slug: 'suppliers.payments', module: 'suppliers', description: 'Process supplier payments' },
      
      // Product Management
      { name: 'View Products', slug: 'products.view', module: 'products', description: 'View product list' },
      { name: 'Create Product', slug: 'products.create', module: 'products', description: 'Add new products' },
      { name: 'Edit Product', slug: 'products.edit', module: 'products', description: 'Edit product details' },
      { name: 'Delete Product', slug: 'products.delete', module: 'products', description: 'Delete products' },
      { name: 'Manage Categories', slug: 'products.categories', module: 'products', description: 'Manage product categories' },
      { name: 'Import Products', slug: 'products.import', module: 'products', description: 'Import products from file' },
      { name: 'Export Products', slug: 'products.export', module: 'products', description: 'Export product data' },
      { name: 'Manage Barcodes', slug: 'products.barcodes', module: 'products', description: 'Generate and manage barcodes' },
      
      // Raw Materials
      { name: 'View Raw Materials', slug: 'raw_materials.view', module: 'raw_materials', description: 'View raw materials list' },
      { name: 'Create Raw Material', slug: 'raw_materials.create', module: 'raw_materials', description: 'Add raw materials' },
      { name: 'Edit Raw Material', slug: 'raw_materials.edit', module: 'raw_materials', description: 'Edit raw materials' },
      { name: 'Delete Raw Material', slug: 'raw_materials.delete', module: 'raw_materials', description: 'Delete raw materials' },
      { name: 'Manage Stock Movements', slug: 'raw_materials.stock', module: 'raw_materials', description: 'Record stock movements' },
      { name: 'View Stock History', slug: 'raw_materials.history', module: 'raw_materials', description: 'View stock movement history' },
      
      // Ingredients
      { name: 'View Ingredients', slug: 'ingredients.view', module: 'ingredients', description: 'View ingredient recipes' },
      { name: 'Create Recipe', slug: 'ingredients.create', module: 'ingredients', description: 'Create product recipes' },
      { name: 'Edit Recipe', slug: 'ingredients.edit', module: 'ingredients', description: 'Edit recipes' },
      { name: 'Delete Recipe', slug: 'ingredients.delete', module: 'ingredients', description: 'Delete recipes' },
      
      // Inventory
      { name: 'View Inventory', slug: 'inventory.view', module: 'inventory', description: 'View inventory levels' },
      { name: 'Adjust Inventory', slug: 'inventory.adjust', module: 'inventory', description: 'Make inventory adjustments' },
      { name: 'View Stock Alerts', slug: 'inventory.alerts', module: 'inventory', description: 'View low stock alerts' },
      { name: 'Manage Stock In', slug: 'inventory.stock_in', module: 'inventory', description: 'Record stock purchases' },
      { name: 'Transfer Stock', slug: 'inventory.transfer', module: 'inventory', description: 'Transfer between locations' },
      { name: 'View Stock Value', slug: 'inventory.value', module: 'inventory', description: 'View inventory valuation' },
      { name: 'Manage Batches', slug: 'inventory.batches', module: 'inventory', description: 'Manage batch numbers' },
      
      // Billing / Sales
      { name: 'Create Bill', slug: 'bills.create', module: 'billing', description: 'Create new bills' },
      { name: 'View Bills', slug: 'bills.view', module: 'billing', description: 'View bill list' },
      { name: 'Edit Bill', slug: 'bills.edit', module: 'billing', description: 'Edit existing bills' },
      { name: 'Delete Bill', slug: 'bills.delete', module: 'billing', description: 'Delete bills' },
      { name: 'Void Bill', slug: 'bills.void', module: 'billing', description: 'Void transactions' },
      { name: 'Process Returns', slug: 'bills.returns', module: 'billing', description: 'Process product returns' },
      { name: 'View Sales Reports', slug: 'bills.reports', module: 'billing', description: 'View sales reports' },
      { name: 'Apply Discounts', slug: 'bills.discounts', module: 'billing', description: 'Apply discounts to bills' },
      
      // Expenses
      { name: 'View Expenses', slug: 'expenses.view', module: 'expenses', description: 'View expense list' },
      { name: 'Create Expense', slug: 'expenses.create', module: 'expenses', description: 'Add new expenses' },
      { name: 'Edit Expense', slug: 'expenses.edit', module: 'expenses', description: 'Edit expenses' },
      { name: 'Delete Expense', slug: 'expenses.delete', module: 'expenses', description: 'Delete expenses' },
      { name: 'Manage Categories', slug: 'expenses.categories', module: 'expenses', description: 'Manage expense categories' },
      
      // Cash Management
      { name: 'View Cash Submissions', slug: 'cash.view', module: 'cash', description: 'View cash submissions' },
      { name: 'Submit Cash', slug: 'cash.submit', module: 'cash', description: 'Submit daily cash' },
      { name: 'Verify Cash', slug: 'cash.verify', module: 'cash', description: 'Verify cash submissions' },
      { name: 'View Cash Reports', slug: 'cash.reports', module: 'cash', description: 'View cash reports' },
      
      // Reports & Analytics
      { name: 'View Purchase Reports', slug: 'reports.purchases', module: 'reports', description: 'Access purchase reports' },
      { name: 'View Profit Reports', slug: 'reports.profit', module: 'reports', description: 'View profit/loss reports' },
      { name: 'View Inventory Reports', slug: 'reports.inventory', module: 'reports', description: 'Inventory reports' },
      { name: 'View Customer Reports', slug: 'reports.customers', module: 'reports', description: 'Customer reports' },
      { name: 'View Tax Reports', slug: 'reports.tax', module: 'reports', description: 'Tax reports' },
      { name: 'Generate Custom Reports', slug: 'reports.custom', module: 'reports', description: 'Create custom reports' },
      
      // Subscription & Billing (SaaS)
      { name: 'View Subscriptions', slug: 'subscriptions.view', module: 'billing', description: 'View shop subscriptions' },
      { name: 'Manage Subscriptions', slug: 'subscriptions.manage', module: 'billing', description: 'Manage subscriptions' },
      { name: 'View Plans', slug: 'plans.view', module: 'billing', description: 'View pricing plans' },
      { name: 'Manage Plans', slug: 'plans.manage', module: 'billing', description: 'Create/edit pricing plans' },
      { name: 'View Invoices', slug: 'invoices.view', module: 'billing', description: 'View billing invoices' },
      
      // System / Backup
      { name: 'View Backups', slug: 'backups.view', module: 'system', description: 'View backup list' },
      { name: 'Create Backup', slug: 'backups.create', module: 'system', description: 'Create system backups' },
      { name: 'Restore Backup', slug: 'backups.restore', module: 'system', description: 'Restore from backups' },
      { name: 'Delete Backup', slug: 'backups.delete', module: 'system', description: 'Delete backups' },
      { name: 'View System Logs', slug: 'system.logs', module: 'system', description: 'View system activity logs' },
      { name: 'Manage Settings', slug: 'system.settings', module: 'system', description: 'Configure system settings' },
      
      // Feedback & Support
      { name: 'View Feedback', slug: 'feedback.view', module: 'support', description: 'View customer feedback' },
      { name: 'Respond to Feedback', slug: 'feedback.respond', module: 'support', description: 'Reply to feedback' },
      { name: 'Manage Tickets', slug: 'support.tickets', module: 'support', description: 'Manage support tickets' },
      
      // Admin Actions
      { name: 'View Admin Actions', slug: 'admin_actions.view', module: 'admin', description: 'View admin action logs' },
      { name: 'Perform Admin Actions', slug: 'admin_actions.perform', module: 'admin', description: 'Execute admin actions' }
    ];

    // Generate IDs using uuidv4() because id is char(36) in DB
    const insertData = permissions.map(p => ({
      id: uuidv4(), 
      name: p.name,
      slug: p.slug,
      description: p.description,
      module: p.module,
      status: 'active',
      created_at: new Date(),
      updated_at: new Date()
    }));

    await queryInterface.bulkInsert('permissions', insertData);
    console.log(`✅ ${insertData.length} Permissions seeded successfully.`);
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.bulkDelete('permissions', null, {});
  }
};