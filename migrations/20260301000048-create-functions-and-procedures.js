'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. Create BIN_TO_UUID
    await queryInterface.sequelize.query(`
      CREATE FUNCTION BIN_TO_UUID(bin BINARY(16)) RETURNS CHAR(36) CHARSET utf8mb4 COLLATE utf8mb4_general_ci DETERMINISTIC RETURN LOWER(CONCAT(
          HEX(SUBSTR(bin, 1, 4)), '-',
          HEX(SUBSTR(bin, 5, 2)), '-',
          HEX(SUBSTR(bin, 7, 2)), '-',
          HEX(SUBSTR(bin, 9, 2)), '-',
          HEX(SUBSTR(bin, 11, 6))
      ));
    `);

    // 2. Create UUID_TO_BIN
    await queryInterface.sequelize.query(`
      CREATE FUNCTION UUID_TO_BIN(uuid CHAR(36)) RETURNS BINARY(16) DETERMINISTIC RETURN UNHEX(REPLACE(uuid, '-', ''));
    `);

    // 3. Create GetUserPermissions
    await queryInterface.sequelize.query(`
      CREATE FUNCTION GetUserPermissions(user_id_param BINARY(16)) RETURNS LONGTEXT CHARSET utf8mb4 COLLATE utf8mb4_bin DETERMINISTIC READS SQL DATA BEGIN
          DECLARE permissions_json JSON;
          SELECT JSON_ARRAYAGG(
              JSON_OBJECT(
                  'id', BIN_TO_UUID(p.id),
                  'name', p.name,
                  'slug', p.slug,
                  'module', p.module
              )
          ) INTO permissions_json
          FROM (
              SELECT DISTINCT p.id, p.name, p.slug, p.module
              FROM users u
              LEFT JOIN role_permissions rp ON u.role_id = rp.role_id
              JOIN permissions p ON rp.permission_id = p.id
              WHERE u.id = user_id_param AND p.status = 'active'
              UNION
              SELECT DISTINCT p.id, p.name, p.slug, p.module
              FROM user_permissions up
              JOIN permissions p ON up.permission_id = p.id
              WHERE up.user_id = user_id_param AND p.status = 'active'
          ) AS user_perms;
          RETURN permissions_json;
      END;
    `);

    // 4. Create UserHasPermission
    await queryInterface.sequelize.query(`
      CREATE FUNCTION UserHasPermission(user_id_param BINARY(16), permission_slug VARCHAR(150)) RETURNS TINYINT(1) DETERMINISTIC READS SQL DATA BEGIN
          DECLARE has_permission BOOLEAN;
          SELECT EXISTS(
              SELECT 1 FROM users u
              LEFT JOIN role_permissions rp ON u.role_id = rp.role_id
              LEFT JOIN permissions p ON rp.permission_id = p.id
              WHERE u.id = user_id_param 
              AND p.slug = permission_slug
              AND p.status = 'active'
              UNION
              SELECT 1 FROM user_permissions up
              JOIN permissions p ON up.permission_id = p.id
              WHERE up.user_id = user_id_param 
              AND p.slug = permission_slug
              AND p.status = 'active'
          ) INTO has_permission;
          RETURN has_permission;
      END;
    `);

    // 5. Create AssignModulePermissions Procedure
    await queryInterface.sequelize.query(`
      CREATE PROCEDURE AssignModulePermissions(IN role_id_param BINARY(16), IN module_name VARCHAR(100)) BEGIN
          INSERT INTO role_permissions (id, role_id, permission_id, created_at)
          SELECT UUID_TO_BIN(UUID()), role_id_param, p.id, NOW()
          FROM permissions p
          WHERE p.module = module_name
          AND p.status = 'active'
          AND NOT EXISTS (
              SELECT 1 FROM role_permissions rp 
              WHERE rp.role_id = role_id_param AND rp.permission_id = p.id
          );
      END;
    `);

    // 6. Create GrantAllPermissionsToRole Procedure
    await queryInterface.sequelize.query(`
      CREATE PROCEDURE GrantAllPermissionsToRole(IN role_id_param BINARY(16)) BEGIN
          DECLARE done INT DEFAULT FALSE;
          DECLARE perm_id BINARY(16);
          DECLARE cur CURSOR FOR SELECT id FROM permissions WHERE status = 'active';
          DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = TRUE;
          OPEN cur;
          read_loop: LOOP
              FETCH cur INTO perm_id;
              IF done THEN
                  LEAVE read_loop;
              END IF;
              INSERT IGNORE INTO role_permissions (id, role_id, permission_id, created_at)
              VALUES (UUID_TO_BIN(UUID()), role_id_param, perm_id, NOW());
          END LOOP;
          CLOSE cur;
      END;
    `);
  },
  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP PROCEDURE IF EXISTS AssignModulePermissions;');
    await queryInterface.sequelize.query('DROP PROCEDURE IF EXISTS GrantAllPermissionsToRole;');
    await queryInterface.sequelize.query('DROP FUNCTION IF EXISTS UserHasPermission;');
    await queryInterface.sequelize.query('DROP FUNCTION IF EXISTS GetUserPermissions;');
    await queryInterface.sequelize.query('DROP FUNCTION IF EXISTS UUID_TO_BIN;');
    await queryInterface.sequelize.query('DROP FUNCTION IF EXISTS BIN_TO_UUID;');
  }
};