const crypto = require('crypto');
const { pool } = require('../db');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

/* ============================================================
   Helpers
   ============================================================ */

async function getEffectiveLimit(shopId, limitKey) {
    const [rows] = await pool.execute(
        `SELECT MAX(pl.limit_value) AS limit_value
           FROM subscriptions s
           JOIN plan_limits pl ON pl.plan_id = s.plan_id AND pl.limit_key = ?
          WHERE s.shop_id = ?
            AND s.status IN ('active', 'trialing')
            AND (s.ends_at IS NULL OR s.ends_at > NOW())`,
        [limitKey, shopId]
    );
    if (!rows.length || rows[0].limit_value === null) return 0;
    return Number(rows[0].limit_value);
}

async function getEffectiveBranchLimit(shopId) {
    return getEffectiveLimit(shopId, 'branches');
}

async function getUsage(shopId, counterKey, conn = pool) {
    const [rows] = await conn.execute(
        `SELECT used_value FROM usage_counters
          WHERE shop_id = ? AND counter_key = ? LIMIT 1`,
        [shopId, counterKey]
    );
    return rows.length ? Number(rows[0].used_value) : 0;
}

/**
 * Branches the user can SEE in the switcher.
 * Rules:
 *  - Admin / Super Admin: all active branches in the shop
 *  - Others: only branches assigned via branch_has_users
 */
async function getAccessibleBranches(userId, shopId, roleName) {
    const isOwner = ['Admin', 'Super Admin'].includes(roleName);

    if (isOwner) {
        const [rows] = await pool.execute(
            `SELECT id, name, email, is_main, status
               FROM branches
              WHERE shop_id = ? AND status = 'active'
              ORDER BY is_main DESC, name ASC`,
            [shopId]
        );
        return rows;
    }

    const [rows] = await pool.execute(
        `SELECT b.id, b.name, b.email, b.is_main, b.status,
                bu.is_primary
           FROM branches b
           JOIN branch_has_users bu ON bu.branch_id = b.id AND bu.user_id = ?
          WHERE b.shop_id = ? AND b.status = 'active'
          ORDER BY bu.is_primary DESC, b.is_main DESC, b.name ASC`,
        [userId, shopId]
    );
    return rows;
}

/**
 * Does the user have permission to switch branch?
 * Checks DB directly — no reliance on session cache.
 */
async function canSwitchBranch(userId, roleName) {
    // Super Admin → always
    if (roleName === 'Super Admin') return true;

    try {
        const [rows] = await pool.execute(
            `SELECT 1
               FROM users u
               JOIN role_permissions rp ON rp.role_id = u.role_id
               JOIN permissions p ON p.id = rp.permission_id
              WHERE u.id = ?
                AND p.slug = 'branches.switch'
                AND p.status = 'active'
              LIMIT 1`,
            [userId]
        );
        if (rows.length > 0) return true;

        // Also allow user-level permission override
        const [userPerms] = await pool.execute(
            `SELECT 1
               FROM user_permissions up
               JOIN permissions p ON p.id = up.permission_id
              WHERE up.user_id = ?
                AND p.slug = 'branches.switch'
                AND p.status = 'active'
              LIMIT 1`,
            [userId]
        );
        return userPerms.length > 0;
    } catch (err) {
        console.error('canSwitchBranch error:', err);
        return false;
    }
}

/* ============================================================
   Middleware
   ============================================================ */
const getShopData = async (req, res, next) => {
    if (!req.session.shopId) {
        return res.status(403).json({ success: false, message: 'Shop not identified' });
    }

    try {
        // Fetch user's home branch — this is now the SINGLE source of truth
        let userHomeBranchId = null;
        if (req.session.userId) {
            const [users] = await pool.execute(
                'SELECT home_branch_id FROM users WHERE id = ?',
                [req.session.userId]
            );
            if (users.length > 0) {
                userHomeBranchId = users[0].home_branch_id || null;
            }
        }

        // Always sync session with DB (in case it was changed elsewhere)
        if (userHomeBranchId) {
            req.session.branchId = userHomeBranchId;
        }

        const hasAllBranches =
            req.session.roleName === 'Super Admin' ||
            (Array.isArray(req.session.permissions) &&
             req.session.permissions.includes('branches.all'));

        req.branchId = hasAllBranches ? null : (userHomeBranchId || null);

        const [shops] = await pool.execute(
            'SELECT * FROM shops WHERE id = ?',
            [req.session.shopId]
        );

        req.shop = shops[0] ? {
            id: req.session.shopId,
            name: shops[0].name || 'My Shop',
            logo: shops[0].logo ? `/uploads/shop_logos/${shops[0].logo}` : null,
            currency: shops[0].currency || 'PKR',
            primary_color: shops[0].primary_color || '#e70d8d',
            secondary_color: shops[0].secondary_color || '#592d86'
        } : {
            id: req.session.shopId,
            name: 'My Shop',
            logo: null,
            currency: 'PKR',
            primary_color: '#e70d8d',
            secondary_color: '#592d86'
        };

        next();
    } catch (err) {
        console.error('Error fetching shop/branch details:', err);
        req.shop = {
            id: req.session.shopId,
            name: 'My Shop',
            logo: null,
            currency: 'PKR',
            primary_color: '#e70d8d',
            secondary_color: '#592d86'
        };
        req.branchId = req.session.branchId || null;
        next();
    }
};

/* ============================================================
   1. GET BRANCHES PAGE
   ============================================================ */
const getBranches = async (req, res) => {
    try {
        const shopId   = req.session.shopId;
        const userId   = req.session.userId;
        const roleName = req.session.roleName || '';

        const branches        = await getAccessibleBranches(userId, shopId, roleName);
        const currentBranchId = req.session.branchId || null;   // ⭐ use session only
        const userCanSwitch   = await canSwitchBranch(userId, roleName);

        const [allBranches] = await pool.execute(
            `SELECT COUNT(*) as total,
                    SUM(CASE WHEN status='active'   THEN 1 ELSE 0 END) as active,
                    SUM(CASE WHEN status='inactive' THEN 1 ELSE 0 END) as inactive,
                    SUM(CASE WHEN is_main=1         THEN 1 ELSE 0 END) as main_count
               FROM branches
              WHERE shop_id = ?`,
            [shopId]
        );

        const planLimit = await getEffectiveBranchLimit(shopId);
        const used      = await getUsage(shopId, 'branches');
        const canCreate = planLimit === 0 ? false : used < planLimit;

        res.render('branches/index', {
            title: 'Branches',
            shop: req.shop || {},
            stats: {
                total:      allBranches[0].total      || 0,
                active:     allBranches[0].active     || 0,
                inactive:   allBranches[0].inactive   || 0,
                main_count: allBranches[0].main_count || 0,
                used,
                planLimit:  planLimit > 0 ? planLimit : null
            },
            branches,
            currentBranchId,
            canSwitch: userCanSwitch && branches.length > 1,
            canCreate
        });
    } catch (err) {
        console.error('Error loading branches page:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'Error loading branches',
            shop: req.shop || {}
        });
    }
};

/* ============================================================
   2. POST DATATABLES
   ============================================================ */
const datatables = async (req, res) => {
    try {
        const draw        = parseInt(req.body.draw)   || 1;
        const start       = parseInt(req.body.start)  || 0;
        const length      = parseInt(req.body.length) || 10;
        const searchValue = req.body.search?.value    || '';

        const roleName = req.session.roleName || '';
        const isOwner  = ['Admin', 'Super Admin'].includes(roleName);

        const accessJoin   = isOwner
            ? ''
            : `JOIN branch_has_users bu ON bu.branch_id = b.id AND bu.user_id = ?`;
        const accessParams = isOwner ? [] : [req.session.userId];

        let baseQuery = `
            FROM branches b
            ${accessJoin}
            WHERE b.shop_id = ?
        `;
        let params = [...accessParams, req.session.shopId];

        if (searchValue) {
            baseQuery += ` AND (b.name LIKE ? OR b.address LIKE ? OR b.phone LIKE ? OR b.email LIKE ?)`;
            const like = `%${searchValue}%`;
            params.push(like, like, like, like);
        }

        const [totalRows] = await pool.execute(
            `SELECT COUNT(*) as total FROM branches WHERE shop_id = ?`,
            [req.session.shopId]
        );
        const totalRecords = totalRows[0].total;

        const [filteredRows] = await pool.execute(
            `SELECT COUNT(*) as total ${baseQuery}`,
            params
        );
        const filteredRecords = filteredRows[0].total;

        const columns = ['b.name', 'b.address', 'b.phone', 'b.email', 'b.is_main', 'b.status', 'b.created_at'];
        let orderBy = 'ORDER BY b.is_main DESC, b.created_at DESC';
        if (req.body.order && req.body.order[0]) {
            const idx = parseInt(req.body.order[0].column);
            const dir = req.body.order[0].dir?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
            if (columns[idx]) orderBy = `ORDER BY ${columns[idx]} ${dir}`;
        }

        const [rows] = await pool.execute(
            `SELECT b.id, b.name, b.address, b.phone, b.email, b.is_main, b.status,
                    b.created_at,
                    (SELECT COUNT(*) FROM users u WHERE u.home_branch_id = b.id) as users_count
             ${baseQuery}
             ${orderBy}
             LIMIT ? OFFSET ?`,
            [...params, parseInt(length), parseInt(start)]
        );

        res.json({
            draw,
            recordsTotal:    totalRecords,
            recordsFiltered: filteredRecords,
            data: rows
        });
    } catch (err) {
        console.error('Branch DataTables error:', err);
        res.status(500).json({ error: 'Failed to load data' });
    }
};

/* ============================================================
   3. POST CREATE BRANCH — auto-assign creator to branch_has_users
   ============================================================ */
const createBranch = async (req, res) => {
    const conn = await pool.getConnection();
    try {
        const { name, address, phone, email } = req.body;
        if (!name || !name.trim()) {
            conn.release();
            return res.status(400).json({ success: false, message: 'Branch name is required' });
        }

        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            conn.release();
            return res.status(400).json({ success: false, message: 'Invalid email format' });
        }

        const planLimit = await getEffectiveBranchLimit(req.session.shopId);
        const used      = await getUsage(req.session.shopId, 'branches', conn);

        if (planLimit === 0) {
            conn.release();
            return res.status(403).json({
                success: false,
                message: 'No active subscription found. Please renew your plan to add branches.'
            });
        }
        if (used >= planLimit) {
            conn.release();
            return res.status(403).json({
                success: false,
                message: `Your plan allows only ${planLimit} branch${planLimit > 1 ? 'es' : ''}. Upgrade to add more.`
            });
        }

        await conn.beginTransaction();

        const branchId = crypto.randomUUID();
        await conn.execute(
            `INSERT INTO branches (id, shop_id, name, address, phone, email, is_main, status)
             VALUES (?, ?, ?, ?, ?, ?, 0, 'active')`,
            [
                branchId, req.session.shopId,
                name.trim(),
                address || null,
                phone || null,
                email ? email.trim() : null
            ]
        );

        // ⭐ Creator automatically becomes primary member of the new branch
        await conn.execute(
            `INSERT INTO branch_has_users (id, branch_id, user_id, is_primary)
             VALUES (?, ?, ?, 1)`,
            [crypto.randomUUID(), branchId, req.session.userId]
        );

        // Bump usage counter
        const [usageRow] = await conn.execute(
            `SELECT id FROM usage_counters WHERE shop_id = ? AND counter_key = 'branches' LIMIT 1`,
            [req.session.shopId]
        );
        if (usageRow.length === 0) {
            await conn.execute(
                `INSERT INTO usage_counters (id, shop_id, counter_key, used_value)
                 VALUES (?, ?, 'branches', 1)`,
                [crypto.randomUUID(), req.session.shopId]
            );
        } else {
            await conn.execute(
                `UPDATE usage_counters SET used_value = used_value + 1, updated_at = NOW()
                  WHERE shop_id = ? AND counter_key = 'branches'`,
                [req.session.shopId]
            );
        }

        await conn.commit();
        res.json({ success: true, message: 'Branch created successfully', branchId });
    } catch (err) {
        if (conn) await conn.rollback();
        console.error('Create branch error:', err);
        res.status(500).json({ success: false, message: 'Failed to create branch' });
    } finally {
        conn.release();
    }
};

/* ============================================================
   4. GET BRANCH FOR EDIT
   ============================================================ */
const getBranchForEdit = async (req, res) => {
    try {
        const [rows] = await pool.execute(
            `SELECT id, name, address, phone, email, is_main, status
               FROM branches WHERE id = ? AND shop_id = ?`,
            [req.params.id, req.session.shopId]
        );
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Branch not found' });
        }
        res.json({ success: true, branch: rows[0] });
    } catch (err) {
        console.error('Get branch error:', err);
        res.status(500).json({ success: false, message: 'Error loading branch' });
    }
};

/* ============================================================
   5. PUT UPDATE BRANCH
   ============================================================ */
const updateBranch = async (req, res) => {
    try {
        const { name, address, phone, email } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, message: 'Branch name is required' });
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ success: false, message: 'Invalid email format' });
        }

        await pool.execute(
            `UPDATE branches
                SET name = ?, address = ?, phone = ?, email = ?, updated_at = NOW()
              WHERE id = ? AND shop_id = ?`,
            [
                name.trim(), address || null, phone || null,
                email ? email.trim() : null,
                req.params.id, req.session.shopId
            ]
        );
        res.json({ success: true, message: 'Branch updated' });
    } catch (err) {
        console.error('Update branch error:', err);
        res.status(500).json({ success: false, message: 'Failed to update branch' });
    }
};

/* ============================================================
   6. POST TOGGLE STATUS
   ============================================================ */
const toggleStatus = async (req, res) => {
    try {
        const [rows] = await pool.execute(
            `SELECT is_main FROM branches WHERE id = ? AND shop_id = ?`,
            [req.params.id, req.session.shopId]
        );
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Branch not found' });
        }
        if (rows[0].is_main) {
            return res.status(400).json({ success: false, message: 'Cannot deactivate the main branch' });
        }
        await pool.execute(
            `UPDATE branches
                SET status = CASE WHEN status='active' THEN 'inactive' ELSE 'active' END,
                    updated_at = NOW()
              WHERE id = ? AND shop_id = ?`,
            [req.params.id, req.session.shopId]
        );
        res.json({ success: true, message: 'Status updated' });
    } catch (err) {
        console.error('Toggle branch status error:', err);
        res.status(500).json({ success: false, message: 'Error toggling status' });
    }
};

/* ============================================================
   7. POST SWITCH BRANCH (with full permission + access check)
   ============================================================ */
const switchBranch = async (req, res) => {
    const conn = await pool.getConnection();
    try {
        const { branch_id } = req.body;
        if (!branch_id) {
            conn.release();
            return res.status(400).json({ success: false, message: 'Branch ID required' });
        }

        const roleName = req.session.roleName || '';
        const userId   = req.session.userId;

        // 1️⃣ Verify branch belongs to this shop + is active
        const [branchRows] = await conn.execute(
            `SELECT id, name FROM branches
              WHERE id = ? AND shop_id = ? AND status = 'active' LIMIT 1`,
            [branch_id, req.session.shopId]
        );
        if (branchRows.length === 0) {
            conn.release();
            return res.status(404).json({ success: false, message: 'Branch not found' });
        }

        // 2️⃣ Check permission `branches.switch`
        const allowedToSwitch = await canSwitchBranch(userId, roleName);
        if (!allowedToSwitch) {
            conn.release();
            return res.status(403).json({
                success: false,
                message: 'You do not have permission to switch branches'
            });
        }

        // 3️⃣ For non-owner: verify access via branch_has_users
        const isOwner = ['Admin', 'Super Admin'].includes(roleName);
        if (!isOwner) {
            const [access] = await conn.execute(
                `SELECT 1 FROM branch_has_users
                  WHERE branch_id = ? AND user_id = ? LIMIT 1`,
                [branch_id, userId]
            );
            if (access.length === 0) {
                conn.release();
                return res.status(403).json({
                    success: false,
                    message: 'You do not have access to this branch'
                });
            }
        }

        // 4️⃣ Transaction: update home_branch_id + ensure branch_has_users row
        await conn.beginTransaction();

        // ⭐ Update users.home_branch_id to the new branch
        await conn.execute(
            `UPDATE users 
                SET home_branch_id = ?, updated_at = NOW()
              WHERE id = ? AND shop_id = ?`,
            [branch_id, userId, req.session.shopId]
        );

        // Ensure the pivot row exists (so this user appears in branch's "users")
        const [pivot] = await conn.execute(
            `SELECT 1 FROM branch_has_users WHERE branch_id = ? AND user_id = ? LIMIT 1`,
            [branch_id, userId]
        );
        if (pivot.length === 0) {
            await conn.execute(
                `INSERT INTO branch_has_users (id, branch_id, user_id, is_primary)
                 VALUES (?, ?, ?, 0)`,
                [crypto.randomUUID(), branch_id, userId]
            );
        }

        await conn.commit();

        // 5️⃣ Update session AFTER successful DB update
        req.session.branchId = branch_id;
        req.session.save((err) => {
            if (err) {
                console.error('Session save error:', err);
                return res.status(500).json({ success: false, message: 'Session error' });
            }
            return res.json({
                success: true,
                message: `Switched to ${branchRows[0].name}`,
                branchName: branchRows[0].name
            });
        });
    } catch (err) {
        await conn.rollback();
        console.error('Switch branch error:', err);
        res.status(500).json({ success: false, message: 'Error switching branch' });
    } finally {
        conn.release();
    }
};

/* ============================================================
   8. GET ACCESSIBLE BRANCHES
   ============================================================ */
const listAccessible = async (req, res) => {
    try {
        const branches       = await getAccessibleBranches(
            req.session.userId,
            req.session.shopId,
            req.session.roleName || ''
        );
        const allowedToSwitch = await canSwitchBranch(
            req.session.userId,
            req.session.roleName || ''
        );

        res.json({
            success: true,
            current: req.session.branchId || null,
            canSwitch: allowedToSwitch,
            branches
        });
    } catch (err) {
        console.error('List accessible branches error:', err);
        res.status(500).json({ success: false, message: 'Error' });
    }
};

/* ============================================================
   9. GET USERS OF A BRANCH (employees)
   ============================================================ */
const listBranchUsers = async (req, res) => {
    try {
        const { id } = req.params;

        // Confirm branch belongs to shop
        const [branch] = await pool.execute(
            `SELECT id, name FROM branches WHERE id = ? AND shop_id = ?`,
            [id, req.session.shopId]
        );
        if (branch.length === 0) {
            return res.status(404).json({ success: false, message: 'Branch not found' });
        }

        const [users] = await pool.execute(
            `SELECT u.id, u.name, u.email, u.phone, u.status,
                    bu.is_primary,
                    r.role_name
               FROM branch_has_users bu
               JOIN users u ON u.id = bu.user_id
               LEFT JOIN roles r ON r.id = u.role_id
              WHERE bu.branch_id = ?
              ORDER BY bu.is_primary DESC, u.name ASC`,
            [id]
        );

        res.json({ success: true, branch: branch[0], users });
    } catch (err) {
        console.error('List branch users error:', err);
        res.status(500).json({ success: false, message: 'Error loading users' });
    }
};

/* ============================================================
   10. GET USERS AVAILABLE TO ADD (not yet in branch)
   ============================================================ */
const listAvailableUsers = async (req, res) => {
    try {
        const { id } = req.params;

        const [branch] = await pool.execute(
            `SELECT id FROM branches WHERE id = ? AND shop_id = ?`,
            [id, req.session.shopId]
        );
        if (branch.length === 0) {
            return res.status(404).json({ success: false, message: 'Branch not found' });
        }

        const [users] = await pool.execute(
            `SELECT u.id, u.name, u.email, u.phone
               FROM users u
              WHERE u.shop_id = ?
                AND u.status = 'active'
                AND u.id NOT IN (
                    SELECT bu.user_id FROM branch_has_users bu WHERE bu.branch_id = ?
                )
              ORDER BY u.name ASC`,
            [req.session.shopId, id]
        );

        res.json({ success: true, users });
    } catch (err) {
        console.error('List available users error:', err);
        res.status(500).json({ success: false, message: 'Error loading users' });
    }
};

/* ============================================================
   11. POST ADD USER TO BRANCH
   ============================================================ */
const addUserToBranch = async (req, res) => {
    try {
        const { id } = req.params;
        const { user_id } = req.body;

        if (!user_id) {
            return res.status(400).json({ success: false, message: 'user_id is required' });
        }

        // Confirm branch belongs to shop
        const [branch] = await pool.execute(
            `SELECT id FROM branches WHERE id = ? AND shop_id = ?`,
            [id, req.session.shopId]
        );
        if (branch.length === 0) {
            return res.status(404).json({ success: false, message: 'Branch not found' });
        }

        // Confirm user belongs to shop
        const [user] = await pool.execute(
            `SELECT id FROM users WHERE id = ? AND shop_id = ?`,
            [user_id, req.session.shopId]
        );
        if (user.length === 0) {
            return res.status(404).json({ success: false, message: 'User not found in this shop' });
        }

        // Check not already assigned
        const [existing] = await pool.execute(
            `SELECT 1 FROM branch_has_users WHERE branch_id = ? AND user_id = ?`,
            [id, user_id]
        );
        if (existing.length > 0) {
            return res.status(400).json({ success: false, message: 'User already assigned to this branch' });
        }

        await pool.execute(
            `INSERT INTO branch_has_users (id, branch_id, user_id, is_primary)
             VALUES (?, ?, ?, 0)`,
            [crypto.randomUUID(), id, user_id]
        );

        res.json({ success: true, message: 'User added to branch' });
    } catch (err) {
        console.error('Add user to branch error:', err);
        res.status(500).json({ success: false, message: 'Failed to add user' });
    }
};

/* ============================================================
   12. DELETE REMOVE USER FROM BRANCH
   ============================================================ */
const removeUserFromBranch = async (req, res) => {
    try {
        const { id, userId } = req.params;

        const [branch] = await pool.execute(
            `SELECT id FROM branches WHERE id = ? AND shop_id = ?`,
            [id, req.session.shopId]
        );
        if (branch.length === 0) {
            return res.status(404).json({ success: false, message: 'Branch not found' });
        }

        // Block removal if user's home_branch_id == this branch (primary owner)
        const [user] = await pool.execute(
            `SELECT home_branch_id FROM users WHERE id = ? AND shop_id = ?`,
            [userId, req.session.shopId]
        );
        if (user.length === 0) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }
        if (user[0].home_branch_id === id) {
            return res.status(400).json({
                success: false,
                message: 'Cannot remove user from their home branch. Change their home branch first.'
            });
        }

        await pool.execute(
            `DELETE FROM branch_has_users WHERE branch_id = ? AND user_id = ?`,
            [id, userId]
        );

        res.json({ success: true, message: 'User removed from branch' });
    } catch (err) {
        console.error('Remove user from branch error:', err);
        res.status(500).json({ success: false, message: 'Failed to remove user' });
    }
};

/* ============================================================
   Exports
   ============================================================ */
module.exports = {
    getEffectiveBranchLimit,
    getEffectiveLimit,
    getUsage,
    getAccessibleBranches,
    canSwitchBranch,

    getShopData,

    getBranches,
    datatables,
    createBranch,
    getBranchForEdit,
    updateBranch,
    toggleStatus,
    switchBranch,
    listAccessible,

    listBranchUsers,
    listAvailableUsers,
    addUserToBranch,
    removeUserFromBranch
};