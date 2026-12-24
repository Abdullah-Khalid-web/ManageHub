/**
 * Seeder: Cash Deposit Permissions + Admin Role Assignment
 * Run: node seeders/20261121_cash_permissions.js
 */

const { pool } = require("../db");
const crypto = require("crypto");

const CASH_PERMISSIONS = [
    {
        slug: "cash.view",
        name: "View Cash Submissions",
        description: "View cash submissions list and details",
        module: "cash"
    },
    {
        slug: "cash.submit",
        name: "Submit Cash",
        description: "Submit daily cash deposits",
        module: "cash"
    },
    {
        slug: "cash.verify",
        name: "Verify Cash",
        description: "Verify or reject cash submissions",
        module: "cash"
    },
    {
        slug: "cash.delete",
        name: "Delete Cash Deposit",
        description: "Delete pending cash deposits",
        module: "cash"
    },
    {
        slug: "cash.reports",
        name: "View Cash Reports",
        description: "View cash reports and export",
        module: "cash"
    }
];

// Role IDs from your DB dump
const ROLE_IDS = {
    "Super Admin": "3f02303f-3f25-113f-3f3f-3f65163f5b3f",
    "Admin":       "3f026c5c-3f25-113f-3f3f-3f65163f5b3f"
};

async function ensurePermission(perm) {
    const [existing] = await pool.execute(
        "SELECT id FROM permissions WHERE slug = ? LIMIT 1",
        [perm.slug]
    );

    if (existing.length > 0) {
        console.log(`  ✔ exists: ${perm.slug} (${existing[0].id})`);
        return existing[0].id;
    }

    const id = crypto.randomUUID();
    await pool.execute(
        `INSERT INTO permissions (id, name, slug, description, module, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', NOW(), NOW())`,
        [id, perm.name, perm.slug, perm.description, perm.module]
    );
    console.log(`  ➕ created: ${perm.slug} (${id})`);
    return id;
}

async function assignToRole(roleId, roleName, permissionId, permissionSlug) {
    const [existing] = await pool.execute(
        `SELECT id FROM role_permissions
          WHERE role_id = ? AND permission_id = ? LIMIT 1`,
        [roleId, permissionId]
    );
    if (existing.length > 0) {
        console.log(`  ⏭ already assigned: ${roleName} → ${permissionSlug}`);
        return;
    }
    const id = crypto.randomUUID();
    await pool.execute(
        `INSERT INTO role_permissions (id, role_id, permission_id, created_at)
         VALUES (?, ?, ?, NOW())`,
        [id, roleId, permissionId]
    );
    console.log(`  ✅ assigned: ${roleName} → ${permissionSlug}`);
}

(async () => {
    try {
        console.log("\n=== Cash Permissions Seeder ===\n");

        console.log("Step 1: Ensure permissions exist");
        const permMap = {};
        for (const perm of CASH_PERMISSIONS) {
            permMap[perm.slug] = await ensurePermission(perm);
        }

        console.log("\nStep 2: Assign to roles");
        for (const [roleName, roleId] of Object.entries(ROLE_IDS)) {
            console.log(`\n→ ${roleName}`);
            for (const perm of CASH_PERMISSIONS) {
                await assignToRole(roleId, roleName, permMap[perm.slug], perm.slug);
            }
        }

        console.log("\n=== Done ✅ ===\n");
        process.exit(0);
    } catch (err) {
        console.error("❌ Seeder failed:", err);
        process.exit(1);
    }
})();