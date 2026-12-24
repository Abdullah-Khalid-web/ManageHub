'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // Check if already seeded
    const [existing] = await queryInterface.sequelize.query(`SELECT id FROM currencies LIMIT 1`);
    if (existing.length > 0) {
      console.log('⚠️ Currencies already exist. Skipping...');
      return;
    }

    await queryInterface.bulkInsert('currencies', [
      { code: 'PKR', name: 'Pakistani Rupee', symbol: 'Rs', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'USD', name: 'US Dollar', symbol: '$', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'AED', name: 'UAE Dirham', symbol: 'د.إ', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'SAR', name: 'Saudi Riyal', symbol: 'ر.س', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'GBP', name: 'British Pound', symbol: '£', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'EUR', name: 'Euro', symbol: '€', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'INR', name: 'Indian Rupee', symbol: '₹', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'CAD', name: 'Canadian Dollar', symbol: 'C$', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'CNY', name: 'Chinese Yuan', symbol: '¥', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'TRY', name: 'Turkish Lira', symbol: '₺', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'QAR', name: 'Qatari Riyal', symbol: 'ر.ق', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'KWD', name: 'Kuwaiti Dinar', symbol: 'د.ك', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'BHD', name: 'Bahraini Dinar', symbol: '.د.ب', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'OMR', name: 'Omani Rial', symbol: 'ر.ع.', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'MYR', name: 'Malaysian Ringgit', symbol: 'RM', is_active: 1, created_at: new Date(), updated_at: new Date() },
      { code: 'BDT', name: 'Bangladeshi Taka', symbol: '৳', is_active: 1, created_at: new Date(), updated_at: new Date() }
    ]);

    console.log('✅ 17 Currencies seeded successfully.');
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.bulkDelete('currencies', null, {});
  }
};