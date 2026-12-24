const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

// ==========================================
// MIDDLEWARE: shop + branch context
// ==========================================
const getShopDetails = async (req, res, next) => {
    if (!req.session.shopId) {
        return res.status(403).json({ success: false, message: 'Shop not identified' });
    }

    try {
        // 1. Always fetch user's home_branch_id from DB (source of truth)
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

        // 2. Sync session
        if (userHomeBranchId && req.session.branchId !== userHomeBranchId) {
            req.session.branchId = userHomeBranchId;
        }

        // 3. ONLY platform Super Admin bypasses
        const isPlatformSuperAdmin =
            req.session.roleName === 'Super Admin' && !req.session.shopId;

        req.branchId = isPlatformSuperAdmin ? null : userHomeBranchId;

        // 4. Shop info
        const [shops] = await pool.execute(
            'SELECT * FROM shops WHERE id = ?',
            [req.session.shopId]
        );

        if (shops.length === 0) {
            return res.status(404).json({ success: false, message: 'Shop not found' });
        }

        req.shop = {
            id: req.session.shopId,
            name: shops[0].name || 'My Shop',
            logo: shops[0].logo ? `/uploads/shop_logos/${shops[0].logo}` : null,
            currency: shops[0].currency || 'PKR',
            primary_color: shops[0].primary_color || '#007bff',
            secondary_color: shops[0].secondary_color || '#6c757d'
        };

        next();
    } catch (err) {
        console.error('Error fetching shop details:', err);
        res.status(500).json({ success: false, message: 'Error fetching shop details', details: err.message });
    }
};

// ==========================================
// HELPERS
// ==========================================
function buildQueryString(query) {
    const params = [];
    if (query.role && query.role !== 'all') params.push(`role=${query.role}`);
    if (query.status && query.status !== 'all') params.push(`status=${query.status}`);
    if (query.search) params.push(`search=${encodeURIComponent(query.search)}`);
    if (query.salaryRange && query.salaryRange !== 'all') params.push(`salaryRange=${query.salaryRange}`);
    return params.length > 0 ? '&' + params.join('&') : '';
}

/**
 * Get branch IDs assigned to a user via branch_has_users
 */
async function getUserBranches(userId, shopId, conn = pool) {
    const [rows] = await conn.execute(
        `SELECT b.id, b.name, bu.is_primary
           FROM branch_has_users bu
           JOIN branches b ON b.id = bu.branch_id
          WHERE bu.user_id = ? AND b.shop_id = ?
          ORDER BY bu.is_primary DESC, b.name ASC`,
        [userId, shopId]
    );
    return rows;
}

/**
 * Get all branches in the shop (for the assignment dropdown)
 */
async function getShopBranches(shopId, conn = pool) {
    const [rows] = await conn.execute(
        `SELECT id, name, is_main, status
           FROM branches
          WHERE shop_id = ? AND status = 'active'
          ORDER BY is_main DESC, name ASC`,
        [shopId]
    );
    return rows;
}

// ==========================================
// GET /employees — list employees of current branch
// ==========================================
router.get('/', requirePermissionOrAdmin('employees.view'), getShopDetails, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = 10;
        const offset = (page - 1) * limit;

        const [roles] = await pool.execute(`
            SELECT id, role_name
            FROM roles
            WHERE status = 'active' AND role_name != 'Super Admin'
        `);

        let whereConditions = ['u.shop_id = ?'];
        let queryParams = [req.session.shopId];

        // 🔥 Branch filter — only users assigned to current branch via branch_has_users
        if (req.branchId) {
            whereConditions.push(
                'u.id IN (SELECT user_id FROM branch_has_users WHERE branch_id = ?)'
            );
            queryParams.push(req.branchId);
        }

        if (req.query.role && req.query.role !== 'all') {
            const role = roles.find(r => r.role_name === req.query.role);
            if (role) {
                whereConditions.push('u.role_id = ?');
                queryParams.push(role.id);
            }
        }

        if (req.query.status && req.query.status !== 'all') {
            whereConditions.push('u.status = ?');
            queryParams.push(req.query.status);
        }

        if (req.query.search) {
            whereConditions.push('(u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)');
            queryParams.push(`%${req.query.search}%`, `%${req.query.search}%`, `%${req.query.search}%`);
        }

        if (req.query.salaryRange && req.query.salaryRange !== 'all') {
            switch (req.query.salaryRange) {
                case 'low': whereConditions.push('u.salary < 20000'); break;
                case 'medium': whereConditions.push('u.salary >= 20000 AND u.salary <= 50000'); break;
                case 'high': whereConditions.push('u.salary > 50000'); break;
            }
        }

        const whereClause = 'WHERE ' + whereConditions.join(' AND ');

        const [employees] = await pool.execute(`
            SELECT 
                u.id, u.name, u.email, u.phone, u.cnic,
                r.role_name as role,
                u.salary, u.status, u.notes, u.created_at,
                u.home_branch_id
            FROM users u
            LEFT JOIN roles r ON u.role_id = r.id
            ${whereClause}
            ORDER BY u.created_at DESC
            LIMIT ? OFFSET ?
        `, [...queryParams, limit, offset]);

        const [[{ total }]] = await pool.execute(`
            SELECT COUNT(*) as total 
            FROM users u
            LEFT JOIN roles r ON u.role_id = r.id
            ${whereClause}
        `, queryParams);

        const currentMonth = new Date().toISOString().slice(0, 7);

        const [currentSalaries] = await pool.execute(`
            SELECT user_id, status, net_amount, amount, COALESCE(bonus, 0) as bonus, COALESCE(fine, 0) as fine
            FROM user_salary
            WHERE shop_id = ? AND month = ?
        `, [req.session.shopId, currentMonth]);

        const [activeLoans] = await pool.execute(`
            SELECT user_id, SUM(total_amount - total_paid) as total_due
            FROM user_loan
            WHERE shop_id = ? AND status = 'active'
            GROUP BY user_id
        `, [req.session.shopId]);

        // Load branch assignments for each employee (batch query)
        const employeeIds = employees.map(e => e.id);
        let branchMap = {};
        if (employeeIds.length > 0) {
            const placeholders = employeeIds.map(() => '?').join(',');
            const [branchRows] = await pool.execute(
                `SELECT bu.user_id, b.id AS branch_id, b.name AS branch_name, bu.is_primary
                   FROM branch_has_users bu
                   JOIN branches b ON b.id = bu.branch_id
                  WHERE bu.user_id IN (${placeholders}) AND b.shop_id = ?
                  ORDER BY bu.is_primary DESC, b.name ASC`,
                [...employeeIds, req.session.shopId]
            );
            branchRows.forEach(r => {
                (branchMap[r.user_id] = branchMap[r.user_id] || []).push({
                    id: r.branch_id,
                    name: r.branch_name,
                    is_primary: r.is_primary
                });
            });
        }

        const processedEmployees = employees.map(emp => {
            const salary = currentSalaries.find(s => s.user_id === emp.id);
            const loans = activeLoans.find(l => l.user_id === emp.id);
            return {
                ...emp,
                salary_status: salary ? salary.status : 'not set',
                total_active_loans: loans ? parseFloat(loans.total_due) : 0,
                current_salary: salary,
                branches: branchMap[emp.id] || []
            };
        });

        // Stats — scoped to current branch
        const statsWhere = req.branchId
            ? 'WHERE shop_id = ? AND id IN (SELECT user_id FROM branch_has_users WHERE branch_id = ?)'
            : 'WHERE shop_id = ?';
        const statsParams = req.branchId
            ? [req.session.shopId, req.branchId]
            : [req.session.shopId];

        const [[stats]] = await pool.execute(
            `SELECT COUNT(*) as totalEmployees,
                    COUNT(CASE WHEN status = 'active' THEN 1 END) as activeEmployees
               FROM users ${statsWhere}`,
            statsParams
        );

        const [[salaryStats]] = await pool.execute(`
            SELECT COUNT(*) as pendingSalaries
            FROM user_salary 
            WHERE shop_id = ? AND month = ? AND status = 'pending'
        `, [req.session.shopId, currentMonth]);

        const [[loanStats]] = await pool.execute(`
            SELECT COUNT(DISTINCT user_id) as activeLoans
            FROM user_loan WHERE shop_id = ? AND status = 'active'
        `, [req.session.shopId]);

        const totalStats = {
            totalEmployees: parseInt(stats.totalEmployees) || 0,
            activeEmployees: parseInt(stats.activeEmployees) || 0,
            pendingSalaries: parseInt(salaryStats.pendingSalaries) || 0,
            activeLoans: parseInt(loanStats.activeLoans) || 0
        };

        const totalPages = Math.ceil(total / limit);

        // All branches in shop — for the assign-branch dropdown
        const allBranches = await getShopBranches(req.session.shopId);

        res.render('EmpMgmt/index', {
            title: 'Employee Management',
            employees: processedEmployees,
            roles: roles,
            allBranches,
            currentBranchId: req.branchId,
            currentPage: page,
            totalPages,
            totalStats,
            shop: req.shop,
            query: req.query,
            buildQueryString,
            shopCurrency: req.shop.currency
        });
    } catch (err) {
        console.error('Error fetching employees:', err);
        res.status(500).render('error', { message: 'Failed to load employees', shop: req.shop });
    }
});

// ==========================================
// POST /api/EmpMgmt — Add employee + assign to branches
// ==========================================
router.post('/api/EmpMgmt', requirePermissionOrAdmin('employees.create'), getShopDetails, async (req, res) => {
    let connection;
    try {
        const {
            name, email, phone, cnic, role, salary, password, notes,
            branch_ids   // ⭐ array of branch IDs (or single string)
        } = req.body;

        if (!name || !email || !password || !role) {
            return res.status(400).json({
                success: false,
                message: 'Name, email, password, and role are required'
            });
        }

        // Parse branch_ids — accept array or single value
        let branchIds = [];
        if (Array.isArray(branch_ids)) branchIds = branch_ids.filter(Boolean);
        else if (branch_ids) branchIds = [branch_ids];

        // Default to current branch if none provided
        if (branchIds.length === 0 && req.branchId) {
            branchIds = [req.branchId];
        }

        if (branchIds.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'At least one branch must be assigned'
            });
        }

        // Verify all branch IDs belong to this shop
        const placeholders = branchIds.map(() => '?').join(',');
        const [validBranches] = await pool.execute(
            `SELECT id FROM branches 
              WHERE id IN (${placeholders}) AND shop_id = ? AND status = 'active'`,
            [...branchIds, req.session.shopId]
        );
        if (validBranches.length !== branchIds.length) {
            return res.status(400).json({
                success: false,
                message: 'One or more branches are invalid'
            });
        }

        // Check duplicate email
        const [existingUsers] = await pool.execute(
            'SELECT id FROM users WHERE email = ? AND shop_id = ?',
            [email, req.session.shopId]
        );
        if (existingUsers.length > 0) {
            return res.status(400).json({ success: false, message: 'Email already exists' });
        }

        const [roleResult] = await pool.execute(
            'SELECT id FROM roles WHERE role_name = ?', [role]
        );
        if (roleResult.length === 0) {
            return res.status(400).json({ success: false, message: 'Invalid role selected' });
        }

        const roleId = roleResult[0].id;
        connection = await pool.getConnection();
        await connection.beginTransaction();

        const hashedPassword = await bcrypt.hash(password, 10);
        const userId = crypto.randomUUID();

        // First branch = home branch (primary)
        const primaryBranchId = branchIds[0];

        await connection.execute(`
            INSERT INTO users 
                (id, shop_id, home_branch_id, role_id, name, email, phone, cnic, salary, password, status, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
        `, [
            userId, req.session.shopId, primaryBranchId, roleId,
            name, email, phone || null, cnic || null, salary || null,
            hashedPassword, notes || null
        ]);

        // Insert into branch_has_users for each branch
        for (let i = 0; i < branchIds.length; i++) {
            const bid = branchIds[i];
            const isPrimary = i === 0 ? 1 : 0;
            await connection.execute(
                `INSERT INTO branch_has_users (id, branch_id, user_id, is_primary)
                 VALUES (?, ?, ?, ?)`,
                [crypto.randomUUID(), bid, userId, isPrimary]
            );
        }

        await connection.commit();
        res.json({ success: true, message: 'Employee added successfully', employeeId: userId });
    } catch (err) {
        if (connection) await connection.rollback();
        console.error('Error adding employee:', err);
        res.status(500).json({ success: false, message: 'Failed to add employee' });
    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// PUT /api/EmpMgmt/:id — Update employee + branch assignments
// ==========================================
router.put('/api/EmpMgmt/:id', requirePermissionOrAdmin('employees.edit'), getShopDetails, async (req, res) => {
    let connection;
    try {
        const employeeId = req.params.id;
        const {
            name, email, phone, cnic, role, salary, status, notes,
            branch_ids   // ⭐ optional: array of branch IDs
        } = req.body;

        const [[employee]] = await pool.execute(
            `SELECT id FROM users WHERE id = ? AND shop_id = ?`,
            [employeeId, req.session.shopId]
        );
        if (!employee) {
            return res.status(404).json({ success: false, message: 'Employee not found' });
        }

        const [roleResult] = await pool.execute(
            'SELECT id FROM roles WHERE role_name = ?', [role]
        );
        if (roleResult.length === 0) {
            return res.status(400).json({ success: false, message: 'Invalid role selected' });
        }
        const roleId = roleResult[0].id;

        // Parse branch_ids if provided
        let branchIds = null;
        if (branch_ids !== undefined) {
            branchIds = Array.isArray(branch_ids)
                ? branch_ids.filter(Boolean)
                : (branch_ids ? [branch_ids] : []);

            if (branchIds.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: 'At least one branch must be assigned'
                });
            }

            // Verify branches
            const placeholders = branchIds.map(() => '?').join(',');
            const [validBranches] = await pool.execute(
                `SELECT id FROM branches 
                  WHERE id IN (${placeholders}) AND shop_id = ? AND status = 'active'`,
                [...branchIds, req.session.shopId]
            );
            if (validBranches.length !== branchIds.length) {
                return res.status(400).json({
                    success: false,
                    message: 'One or more branches are invalid'
                });
            }
        }

        connection = await pool.getConnection();
        await connection.beginTransaction();

        // Update user
        const primaryBranchId = branchIds ? branchIds[0] : null;
        if (primaryBranchId) {
            await connection.execute(`
                UPDATE users 
                SET name = ?, email = ?, phone = ?, cnic = ?, role_id = ?, 
                    salary = ?, status = ?, notes = ?, home_branch_id = ?, 
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND shop_id = ?
            `, [
                name, email, phone || null, cnic || null, roleId,
                salary || null, status, notes || null, primaryBranchId,
                employeeId, req.session.shopId
            ]);
        } else {
            await connection.execute(`
                UPDATE users 
                SET name = ?, email = ?, phone = ?, cnic = ?, role_id = ?, 
                    salary = ?, status = ?, notes = ?, 
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND shop_id = ?
            `, [
                name, email, phone || null, cnic || null, roleId,
                salary || null, status, notes || null,
                employeeId, req.session.shopId
            ]);
        }

        // Replace branch assignments if provided
        if (branchIds) {
            await connection.execute(
                `DELETE FROM branch_has_users WHERE user_id = ?`,
                [employeeId]
            );
            for (let i = 0; i < branchIds.length; i++) {
                await connection.execute(
                    `INSERT INTO branch_has_users (id, branch_id, user_id, is_primary)
                     VALUES (?, ?, ?, ?)`,
                    [crypto.randomUUID(), branchIds[i], employeeId, i === 0 ? 1 : 0]
                );
            }
        }

        await connection.commit();
        res.json({ success: true, message: 'Employee updated successfully' });
    } catch (err) {
        if (connection) await connection.rollback();
        console.error('Error updating employee:', err);
        res.status(500).json({ success: false, message: 'Failed to update employee' });
    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// PUT /api/EmpMgmt/:id/status — toggle status
// ==========================================
router.put('/api/EmpMgmt/:id/status', requirePermissionOrAdmin('employees.edit'), getShopDetails, async (req, res) => {
    try {
        const employeeId = req.params.id;
        const { status } = req.body;

        const [[employee]] = await pool.execute(
            `SELECT id FROM users WHERE id = ? AND shop_id = ?`,
            [employeeId, req.session.shopId]
        );
        if (!employee) {
            return res.status(404).json({ success: false, message: 'Employee not found' });
        }

        await pool.execute(
            `UPDATE users SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND shop_id = ?`,
            [status, employeeId, req.session.shopId]
        );

        res.json({
            success: true,
            message: `Employee ${status === 'active' ? 'activated' : 'deactivated'} successfully`
        });
    } catch (err) {
        console.error('Error updating employee status:', err);
        res.status(500).json({ success: false, message: 'Failed to update employee status' });
    }
});

// ==========================================
// GET /api/EmpMgmt/:id — employee details
// ==========================================
router.get('/api/EmpMgmt/:id', requirePermissionOrAdmin('employees.view'), getShopDetails, async (req, res) => {
    try {
        const employeeId = req.params.id;

        const [[employee]] = await pool.execute(`
            SELECT u.id, u.name, u.email, u.phone, u.cnic, r.role_name as role,
                   u.salary, u.status, u.notes, u.created_at, u.home_branch_id
            FROM users u
            LEFT JOIN roles r ON u.role_id = r.id
            WHERE u.id = ? AND u.shop_id = ?
        `, [employeeId, req.session.shopId]);

        if (!employee) {
            return res.status(404).json({ success: false, message: 'Employee not found' });
        }

        const [salaries] = await pool.execute(`
            SELECT month, amount, bonus, fine, net_amount, paid_on, status, notes
            FROM user_salary 
            WHERE user_id = ? AND shop_id = ?
            ORDER BY month DESC LIMIT 12
        `, [employeeId, req.session.shopId]);

        const [loanLedger] = await pool.execute(`
            SELECT l.id as loan_id, l.loan_number, ll.transaction_type, ll.amount,
                   ll.description, ll.payment_method, ll.created_at
            FROM user_loan_ledger ll
            JOIN user_loan l ON ll.loan_id = l.id
            WHERE ll.user_id = ? AND ll.shop_id = ?
            ORDER BY ll.created_at DESC LIMIT 50
        `, [employeeId, req.session.shopId]);

        const [activeLoans] = await pool.execute(`
            SELECT id, loan_number, loan_type, total_amount, total_paid,
                   (total_amount - total_paid) as total_balance,
                   installments, installment_amount, description, loan_date, status, created_at
            FROM user_loan
            WHERE user_id = ? AND shop_id = ? AND status = 'active'
            ORDER BY loan_date ASC
        `, [employeeId, req.session.shopId]);

        const [[loanBalance]] = await pool.execute(`
            SELECT COALESCE(SUM(total_amount - total_paid), 0) as total_balance
            FROM user_loan
            WHERE user_id = ? AND shop_id = ? AND status = 'active'
        `, [employeeId, req.session.shopId]);

        // Branches assigned to this employee
        const branches = await getUserBranches(employeeId, req.session.shopId);
        const allBranches = await getShopBranches(req.session.shopId);

        res.json({
            success: true,
            employee,
            salaries,
            loanLedger,
            activeLoans,
            totalLoanBalance: parseFloat(loanBalance.total_balance) || 0,
            branches,
            allBranches
        });
    } catch (err) {
        console.error('Error fetching employee details:', err);
        res.status(500).json({ success: false, message: 'Failed to load employee details' });
    }
});

// ==========================================
// POST /api/EmpMgmt/:id/salary — pay salary (unchanged)
// ==========================================
router.post('/api/EmpMgmt/:id/salary', requirePermissionOrAdmin('employees.salary.manage'), getShopDetails, async (req, res) => {
    let connection;
    try {
        const employeeId = req.params.id;
        const { month, amount, bonus, fine, loan_deductions, notes, paid_on } = req.body;

        if (!month || !amount) {
            return res.status(400).json({ success: false, message: 'Month and amount are required' });
        }

        const [[employee]] = await pool.execute(
            `SELECT id, salary FROM users WHERE id = ? AND shop_id = ?`,
            [employeeId, req.session.shopId]
        );
        if (!employee) {
            return res.status(404).json({ success: false, message: 'Employee not found' });
        }

        connection = await pool.getConnection();
        await connection.beginTransaction();

        const [existingSalary] = await connection.execute(`
            SELECT id, status FROM user_salary WHERE user_id = ? AND shop_id = ? AND month = ?
        `, [employeeId, req.session.shopId, month]);

        if (existingSalary.length > 0 && existingSalary[0].status === 'paid') {
            await connection.rollback();
            return res.status(400).json({ success: false, message: 'Salary for this month is already paid.' });
        }

        let netAmount = parseFloat(amount) + (parseFloat(bonus) || 0) - (parseFloat(fine) || 0);
        let totalLoanDeductions = 0;
        let processedLoans = [];

if (loan_deductions && loan_deductions.length > 0) {
    // ⭐ Prevent duplicate loan_ids in the same request
    const seenLoanIds = new Set();

    for (const deduction of loan_deductions) {
        if (!deduction.amount || parseFloat(deduction.amount) <= 0) continue;
        if (seenLoanIds.has(deduction.loan_id)) {
            console.warn('Duplicate loan_id in deductions, skipping:', deduction.loan_id);
            continue;
        }
        seenLoanIds.add(deduction.loan_id);

        const [loan] = await connection.execute(`
            SELECT id, (total_amount - total_paid) as total_balance FROM user_loan
            WHERE id = ? AND user_id = ? AND shop_id = ? AND status = 'active'
        `, [deduction.loan_id, employeeId, req.session.shopId]);

        if (loan.length > 0 && parseFloat(loan[0].total_balance) > 0) {
            const loanRecord = loan[0];
            const deductionAmount = Math.min(parseFloat(deduction.amount), parseFloat(loanRecord.total_balance));

            if (deductionAmount <= 0) continue;

            // ⭐ INSERT ledger — the AFTER INSERT trigger automatically
            //    updates user_loan.total_paid and status. Do NOT update manually.
            const ledgerId = crypto.randomUUID();
            await connection.execute(`
                INSERT INTO user_loan_ledger
                    (id, loan_id, shop_id, user_id, transaction_type, amount, description, reference_type, created_by)
                VALUES (?, ?, ?, ?, 'debit', ?, ?, 'salary_deduction', ?)
            `, [ledgerId, deduction.loan_id, req.session.shopId, employeeId, deductionAmount, `Salary deduction for ${month}`, req.session.userId || null]);

            totalLoanDeductions += deductionAmount;
            processedLoans.push({
                loan_id: deduction.loan_id,
                amount: deductionAmount,
                new_balance: parseFloat(loanRecord.total_balance) - deductionAmount
            });
        }
    }
    netAmount -= totalLoanDeductions;
}

        if (netAmount < 0) netAmount = 0;

        const salaryId = crypto.randomUUID();

        if (existingSalary.length > 0) {
            await connection.execute(`
                UPDATE user_salary SET amount = ?, bonus = ?, fine = ?, net_amount = ?, status = 'paid', paid_on = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
                WHERE user_id = ? AND shop_id = ? AND month = ?
            `, [amount, bonus || 0, fine || 0, netAmount, paid_on || new Date(), notes, employeeId, req.session.shopId, month]);
        } else {
            await connection.execute(`
                INSERT INTO user_salary (id, shop_id, user_id, amount, bonus, fine, net_amount, month, paid_on, status, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?)
            `, [salaryId, req.session.shopId, employeeId, amount, bonus || 0, fine || 0, netAmount, month, paid_on || new Date(), notes]);
        }

        await connection.commit();
        res.json({ success: true, message: 'Salary paid successfully', netAmount, totalDeductions: totalLoanDeductions });
    } catch (err) {
        if (connection) await connection.rollback();
        console.error('Error processing salary:', err);
        res.status(500).json({ success: false, message: 'Failed to process salary payment: ' + err.message });
    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// POST /api/EmpMgmt/:id/loan — add loan (unchanged)
// ==========================================
router.post('/api/EmpMgmt/:id/loan', requirePermissionOrAdmin('employees.loans.manage'), getShopDetails, async (req, res) => {
    let connection;
    try {
        const employeeId = req.params.id;
        const { amount, description, loan_type, installments } = req.body;

        if (!amount || !description) {
            return res.status(400).json({ success: false, message: 'Amount and description are required' });
        }

        const [[employee]] = await pool.execute(
            `SELECT id FROM users WHERE id = ? AND shop_id = ?`,
            [employeeId, req.session.shopId]
        );
        if (!employee) {
            return res.status(404).json({ success: false, message: 'Employee not found' });
        }

        connection = await pool.getConnection();
        await connection.beginTransaction();

        const shopSegment = req.session.shopId.replace(/-/g, '').slice(0, 6).toUpperCase();
        const datePrefix = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const loanNumberPrefix = `LOAN-${shopSegment}-${datePrefix}-`;

        const [existingLoanNumbers] = await connection.execute(`
            SELECT loan_number FROM user_loan WHERE shop_id = ? AND loan_number LIKE ?
        `, [req.session.shopId, `${loanNumberPrefix}%`]);

        const maxSequence = existingLoanNumbers.reduce((max, row) => {
            const seq = parseInt(row.loan_number.slice(loanNumberPrefix.length), 10);
            return Number.isNaN(seq) ? max : Math.max(max, seq);
        }, 0);

        const loanNumber = loanNumberPrefix + String(maxSequence + 1).padStart(4, '0');
        const loanId = crypto.randomUUID();
        const loanAmount = parseFloat(amount);
        const numInstallments = parseInt(installments) || 1;
        const installmentAmount = loan_type === 'installment' ? Math.ceil(loanAmount / numInstallments) : null;

        await connection.execute(`
            INSERT INTO user_loan (id, shop_id, user_id, loan_number, loan_type, total_amount, installments, installment_amount, description, loan_date, status, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
        `, [loanId, req.session.shopId, employeeId, loanNumber, loan_type || 'full', loanAmount, numInstallments, installmentAmount, description, new Date().toISOString().split('T')[0], req.session.userId || null]);

        const ledgerId = crypto.randomUUID();
        await connection.execute(`
            INSERT INTO user_loan_ledger (id, loan_id, shop_id, user_id, transaction_type, amount, description, created_by)
            VALUES (?, ?, ?, ?, 'credit', ?, ?, ?)
        `, [ledgerId, loanId, req.session.shopId, employeeId, loanAmount, `Loan given: ${description}`, req.session.userId || null]);

        await connection.commit();
        res.json({ success: true, message: 'Loan added successfully', loanId, loanNumber });
    } catch (err) {
        if (connection) await connection.rollback();
        console.error('Error adding loan:', err);
        res.status(500).json({ success: false, message: 'Failed to add loan: ' + err.message });
    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// POST /api/EmpMgmt/:id/loan/payment — loan payment (unchanged)
// ==========================================
router.post('/api/EmpMgmt/:id/loan/payment', requirePermissionOrAdmin('employees.loans.manage'), getShopDetails, async (req, res) => {
    let connection;
    try {
        const employeeId = req.params.id;
        const { amount, description, payment_method, loan_payments } = req.body;

        if (!amount || amount <= 0) {
            return res.status(400).json({ success: false, message: 'Valid payment amount is required' });
        }
        if (!loan_payments || loan_payments.length === 0) {
            return res.status(400).json({ success: false, message: 'Please select at least one loan to pay' });
        }

        const [employees] = await pool.execute(
            `SELECT id FROM users WHERE id = ? AND shop_id = ?`,
            [employeeId, req.session.shopId]
        );
        if (employees.length === 0) {
            return res.status(404).json({ success: false, message: 'Employee not found' });
        }

        connection = await pool.getConnection();
        await connection.beginTransaction();

        let totalAppliedAmount = 0;
        let processedLoans = [];

// ⭐ Prevent duplicate loan_ids in the same request
const seenLoanIds = new Set();

for (const loanPayment of loan_payments) {
    const loanId = loanPayment.loan_id;
    let paymentAmount = parseFloat(loanPayment.amount);
    if (paymentAmount <= 0) continue;
    if (seenLoanIds.has(loanId)) {
        console.warn('Duplicate loan_id in payments, skipping:', loanId);
        continue;
    }
    seenLoanIds.add(loanId);

    const [loans] = await connection.execute(`
        SELECT id, (total_amount - total_paid) as total_balance, loan_number
        FROM user_loan
        WHERE id = ? AND user_id = ? AND shop_id = ? AND status = 'active'
    `, [loanId, employeeId, req.session.shopId]);

    if (loans.length === 0) continue;

    const loanRecord = loans[0];
    const paymentToLoan = Math.min(paymentAmount, parseFloat(loanRecord.total_balance));

    if (paymentToLoan > 0) {
        const newTotalBalance = parseFloat(loanRecord.total_balance) - paymentToLoan;
        const newStatus = newTotalBalance <= 0 ? 'paid' : 'active';

        // ⭐ INSERT ledger — trigger handles user_loan.total_paid automatically
        const ledgerId = crypto.randomUUID();
        await connection.execute(`
            INSERT INTO user_loan_ledger
                (id, loan_id, shop_id, user_id, transaction_type, amount, description, payment_method, reference_type, created_by)
            VALUES (?, ?, ?, ?, 'debit', ?, ?, ?, 'direct_payment', ?)
        `, [ledgerId, loanId, req.session.shopId, employeeId, paymentToLoan, `${description || 'Direct payment'}`, payment_method || 'cash', req.session.userId || null]);

        // ❌ REMOVED: manual UPDATE user_loan SET total_paid ...

        processedLoans.push({
            loan_id: loanId,
            loan_number: loanRecord.loan_number,
            amount: paymentToLoan,
            new_balance: newTotalBalance,
            status: newStatus
        });
        totalAppliedAmount += paymentToLoan;
    }
}
        await connection.commit();
        res.json({
            success: true,
            message: 'Loan payment processed successfully',
            amountPaid: parseFloat(amount),
            amountApplied: totalAppliedAmount,
            processedLoans
        });
    } catch (err) {
        if (connection) await connection.rollback();
        console.error('Error processing loan payment:', err);
        res.status(500).json({ success: false, message: 'Failed to process loan payment: ' + err.message });
    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// DELETE /api/EmpMgmt/:id — delete employee
// ==========================================
router.delete('/api/EmpMgmt/:id', requirePermissionOrAdmin('employees.delete'), getShopDetails, async (req, res) => {
    let connection;
    try {
        const employeeId = req.params.id;

        const [[employee]] = await pool.execute(
            `SELECT id FROM users WHERE id = ? AND shop_id = ?`,
            [employeeId, req.session.shopId]
        );
        if (!employee) {
            return res.status(404).json({ success: false, message: 'Employee not found' });
        }

        const [[pendingLoans]] = await pool.execute(`
            SELECT COUNT(*) as count FROM user_loan
            WHERE user_id = ? AND shop_id = ? AND status = 'active'
        `, [employeeId, req.session.shopId]);

        if (parseInt(pendingLoans.count) > 0) {
            return res.status(400).json({ success: false, message: 'Cannot delete employee with pending loans' });
        }

        connection = await pool.getConnection();
        await connection.beginTransaction();

        // Remove branch assignments
        await connection.execute(`DELETE FROM branch_has_users WHERE user_id = ?`, [employeeId]);

        await connection.execute(`DELETE FROM user_loan WHERE user_id = ? AND shop_id = ?`, [employeeId, req.session.shopId]);
        await connection.execute(`DELETE FROM user_salary WHERE user_id = ? AND shop_id = ?`, [employeeId, req.session.shopId]);
        await connection.execute(`DELETE FROM users WHERE id = ? AND shop_id = ?`, [employeeId, req.session.shopId]);

        await connection.commit();
        res.json({ success: true, message: 'Employee deleted successfully' });
    } catch (err) {
        if (connection) await connection.rollback();
        console.error('Error deleting employee:', err);
        res.status(500).json({ success: false, message: 'Failed to delete employee' });
    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// GET /api/EmpMgmt/roles
// ==========================================
router.get('/api/EmpMgmt/roles', requirePermissionOrAdmin('employees.view'), getShopDetails, async (req, res) => {
    try {
        const [roles] = await pool.execute(`
            SELECT id, role_name FROM roles WHERE status = 'active' AND role_name != 'Super Admin' ORDER BY role_name
        `);
        res.json({ success: true, roles });
    } catch (err) {
        console.error('Error fetching roles:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch roles' });
    }
});

// ==========================================
// GET /api/EmpMgmt/:id/loans
// ==========================================
router.get('/api/EmpMgmt/:id/loans', requirePermissionOrAdmin('employees.loans.view'), getShopDetails, async (req, res) => {
    try {
        const employeeId = req.params.id;
        const [loans] = await pool.execute(`
            SELECT id, loan_number, loan_type, total_amount, total_paid,
                   (total_amount - total_paid) as total_balance,
                   installments, installment_amount, description, loan_date, status, created_at
            FROM user_loan WHERE user_id = ? AND shop_id = ? ORDER BY loan_date DESC
        `, [employeeId, req.session.shopId]);
        res.json({ success: true, loans });
    } catch (err) {
        console.error('Error fetching employee loans:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch loans' });
    }
});

// ==========================================
// GET /api/EmpMgmt/:id/loan/:loanId/ledger
// ==========================================
router.get('/api/EmpMgmt/:id/loan/:loanId/ledger', requirePermissionOrAdmin('employees.loans.view'), getShopDetails, async (req, res) => {
    try {
        const { id, loanId } = req.params;
        const [ledger] = await pool.execute(`
            SELECT transaction_type, amount, description, payment_method, created_at
            FROM user_loan_ledger
            WHERE loan_id = ? AND user_id = ? AND shop_id = ?
            ORDER BY created_at DESC
        `, [loanId, id, req.session.shopId]);
        res.json({ success: true, ledger });
    } catch (err) {
        console.error('Error fetching loan ledger:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch loan ledger' });
    }
});

module.exports = router;