'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    const queryInterfaceRaw = queryInterface.sequelize;
    try {
      // 1. users table se shop_id ki foreign key constraint drop karo
      await queryInterfaceRaw.query(`ALTER TABLE users DROP FOREIGN KEY users_ibfk_1`);
      
      // 2. shop_id ko NULLABLE kardo
      await queryInterfaceRaw.query(`ALTER TABLE users MODIFY shop_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL`);
      
      // 3. Wapis Foreign Key add karo (ON DELETE SET NULL ke sath)
      await queryInterfaceRaw.query(`ALTER TABLE users ADD CONSTRAINT users_ibfk_1 FOREIGN KEY (shop_id) REFERENCES shops (id) ON DELETE SET NULL ON UPDATE CASCADE`);
      
      console.log('✅ users.shop_id can now be NULL for Super Admin.');
    } catch (err) {
      console.error('❌ Migration Error:', err);
      throw err;
    }
  },

  down: async (queryInterface, Sequelize) => {
    // Rollback logic (optional)
  }
};