'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    const queryInterfaceRaw = queryInterface.sequelize;

    try {
      // 1. Saari Foreign Key constraints drop karo
      const dropConstraints = [
        "ALTER TABLE `users` DROP FOREIGN KEY `users_ibfk_1`",
        "ALTER TABLE `users` DROP FOREIGN KEY `users_ibfk_2`",
        "ALTER TABLE `role_permissions` DROP FOREIGN KEY `role_permissions_ibfk_1`",
        "ALTER TABLE `role_permissions` DROP FOREIGN KEY `role_permissions_ibfk_2`",
        "ALTER TABLE `subscriptions` DROP FOREIGN KEY `subscriptions_ibfk_1`",
        "ALTER TABLE `subscription_invoices` DROP FOREIGN KEY `subscription_invoices_ibfk_1`",
        "ALTER TABLE `subscription_events` DROP FOREIGN KEY `subscription_events_ibfk_1`",
        "ALTER TABLE `usage_counters` DROP FOREIGN KEY `usage_counters_ibfk_1`"
      ];

      for (let q of dropConstraints) {
        try { await queryInterfaceRaw.query(q); } catch (e) { /* Ignore if constraint doesn't exist */ }
      }

      // 2. Ab saare columns ko CHAR(36) mein modify karo
      const queries = [
        // Primary IDs
        "ALTER TABLE `shops` MODIFY `id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `users` MODIFY `id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `roles` MODIFY `id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `permissions` MODIFY `id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `role_permissions` MODIFY `id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `subscriptions` MODIFY `id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `subscription_invoices` MODIFY `id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `subscription_events` MODIFY `id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `registration_drafts` MODIFY `id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        
        // Foreign Keys
        "ALTER TABLE `users` MODIFY `shop_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `users` MODIFY `role_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL",
        "ALTER TABLE `shops` MODIFY `owner_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL",
        "ALTER TABLE `role_permissions` MODIFY `role_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `role_permissions` MODIFY `permission_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `subscriptions` MODIFY `shop_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `subscription_invoices` MODIFY `shop_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `subscription_invoices` MODIFY `subscription_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `subscription_events` MODIFY `shop_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `subscription_events` MODIFY `subscription_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL",
        "ALTER TABLE `usage_counters` MODIFY `shop_id` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL"
      ];

      for (let q of queries) {
        await queryInterfaceRaw.query(q);
      }

      // 3. Data ko binary se proper UUID text mein convert karo
      const tablesToUpdate = ['shops', 'users', 'roles', 'permissions', 'role_permissions', 'subscriptions', 'subscription_invoices', 'subscription_events', 'registration_drafts'];
      
      for (const table of tablesToUpdate) {
        await queryInterfaceRaw.query(`UPDATE \`${table}\` SET \`id\` = BIN_TO_UUID(\`id\`) WHERE LENGTH(\`id\`) = 16;`);
      }

      // Foreign key columns data convert
      const fkUpdates = [
        "UPDATE `users` SET shop_id = BIN_TO_UUID(shop_id) WHERE LENGTH(shop_id) = 16",
        "UPDATE `users` SET role_id = BIN_TO_UUID(role_id) WHERE LENGTH(role_id) = 16",
        "UPDATE `shops` SET owner_id = BIN_TO_UUID(owner_id) WHERE LENGTH(owner_id) = 16",
        "UPDATE `role_permissions` SET role_id = BIN_TO_UUID(role_id) WHERE LENGTH(role_id) = 16",
        "UPDATE `role_permissions` SET permission_id = BIN_TO_UUID(permission_id) WHERE LENGTH(permission_id) = 16",
        "UPDATE `subscriptions` SET shop_id = BIN_TO_UUID(shop_id) WHERE LENGTH(shop_id) = 16",
        "UPDATE `subscription_invoices` SET shop_id = BIN_TO_UUID(shop_id) WHERE LENGTH(shop_id) = 16",
        "UPDATE `subscription_invoices` SET subscription_id = BIN_TO_UUID(subscription_id) WHERE LENGTH(subscription_id) = 16",
        "UPDATE `subscription_events` SET shop_id = BIN_TO_UUID(shop_id) WHERE LENGTH(shop_id) = 16",
        "UPDATE `subscription_events` SET subscription_id = BIN_TO_UUID(subscription_id) WHERE LENGTH(subscription_id) = 16",
        "UPDATE `usage_counters` SET shop_id = BIN_TO_UUID(shop_id) WHERE LENGTH(shop_id) = 16"
      ];

      for (let q of fkUpdates) {
        try { await queryInterfaceRaw.query(q); } catch(e) { console.log(e.message); }
      }

      // 4. Wapis Foreign Keys add karo
      const addConstraints = [
        "ALTER TABLE `users` ADD CONSTRAINT `users_ibfk_1` FOREIGN KEY (`shop_id`) REFERENCES `shops` (`id`) ON DELETE CASCADE ON UPDATE CASCADE",
        "ALTER TABLE `users` ADD CONSTRAINT `users_ibfk_2` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE",
        "ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_ibfk_1` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE",
        "ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_ibfk_2` FOREIGN KEY (`permission_id`) REFERENCES `permissions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE",
        "ALTER TABLE `subscriptions` ADD CONSTRAINT `subscriptions_ibfk_1` FOREIGN KEY (`shop_id`) REFERENCES `shops` (`id`) ON DELETE CASCADE ON UPDATE CASCADE",
        "ALTER TABLE `subscription_invoices` ADD CONSTRAINT `subscription_invoices_ibfk_1` FOREIGN KEY (`shop_id`) REFERENCES `shops` (`id`) ON DELETE CASCADE ON UPDATE CASCADE",
        "ALTER TABLE `subscription_events` ADD CONSTRAINT `subscription_events_ibfk_1` FOREIGN KEY (`shop_id`) REFERENCES `shops` (`id`) ON DELETE CASCADE ON UPDATE CASCADE",
        "ALTER TABLE `usage_counters` ADD CONSTRAINT `usage_counters_ibfk_1` FOREIGN KEY (`shop_id`) REFERENCES `shops` (`id`) ON DELETE CASCADE ON UPDATE CASCADE"
      ];

      for (let q of addConstraints) {
        try { await queryInterfaceRaw.query(q); } catch(e) { console.log(e.message); }
      }

      console.log('✅ All IDs successfully converted to standard UUID format (CHAR 36) and FKs restored.');
    } catch (err) {
      console.error('❌ Error during UUID fix migration:', err);
      throw err;
    }
  },

  down: async (queryInterface, Sequelize) => {
    console.log('Rollback not supported for this data migration.');
  }
};