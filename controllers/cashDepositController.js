
const { pool } = require("../db");
const { format } = require("date-fns");
const ExcelJS = require("exceljs");
const crypto = require("crypto");

// ==========================================================
// HELPERS
// ==========================================================

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(value) {
    return typeof value === "string" && UUID_RE.test(value);
}

function getUserPermissions(req) {
    if (Array.isArray(req.userPermissions)) return req.userPermissions;
    if (Array.isArray(req.session?.permissions)) return req.session.permissions;
    if (Array.isArray(req.session?.userPermissions)) return req.session.userPermissions;

    return [];
}

// ==========================================================
// MIDDLEWARE: SHOP + BRANCH CONTEXT
// ==========================================================

const getShopData = async (req, res, next) => {
    if (!req.session?.shopId) {
        return res.status(403).json({
            success: false,
            message: "Shop not identified"
        });
    }

    try {
        const shopId = req.session.shopId;
        const userId = req.session.userId;

        let userHomeBranchId = null;

        if (userId) {
            const [users] = await pool.execute(
                "SELECT home_branch_id FROM users WHERE id = ? AND shop_id = ? LIMIT 1",
                [userId, shopId]
            );

            if (users.length) {
                userHomeBranchId = users[0].home_branch_id || null;
            }
        }

        const isSuperAdmin = req.session.roleName === "Super Admin";

        // Super Admin = all branches
        req.branchId = isSuperAdmin ? null : userHomeBranchId;

        // Keep session synchronized without using it as branch source of truth
        if (!isSuperAdmin) {
            req.session.branchId = userHomeBranchId;
        }

        if (process.env.DEBUG_BRANCH === "1") {
            console.log("[cash-deposits] Context:", {
                shopId,
                userId,
                branchId: req.branchId,
                role: req.session.roleName
            });
        }

        const [shops] = await pool.execute(
            "SELECT * FROM shops WHERE id = ? LIMIT 1",
            [shopId]
        );

        const shop = shops[0];

        req.shop = {
            id: shopId,
            name: shop?.name || "My Shop",
            logo: shop?.logo
                ? `/uploads/shop_logos/${shop.logo}`
                : null,
            currency: shop?.currency || "PKR",
            primary_color: shop?.primary_color || "#e70d8d",
            secondary_color: shop?.secondary_color || "#592d86"
        };

        next();

    } catch (err) {
        console.error("Error in getShopData:", err);

        // Do not accidentally apply a stale branch to Super Admin
        req.branchId =
            req.session.roleName === "Super Admin"
                ? null
                : req.session.branchId || null;

        req.shop = {
            id: req.session.shopId,
            name: "My Shop",
            logo: null,
            currency: "PKR",
            primary_color: "#e70d8d",
            secondary_color: "#592d86"
        };

        next();
    }
};

// ==========================================================
// CONTROLLER
// ==========================================================

class CashDepositController {

    constructor() {
        this.getShopData = getShopData;

        this.getCashDeposits = this.getCashDeposits.bind(this);
        this.createCashDeposit = this.createCashDeposit.bind(this);
        this.verifyCashDeposit = this.verifyCashDeposit.bind(this);
        this.deleteCashDeposit = this.deleteCashDeposit.bind(this);
        this.openCashRegister = this.openCashRegister.bind(this);
        this.closeCashRegister = this.closeCashRegister.bind(this);
        this.getCashRegister = this.getCashRegister.bind(this);
        this.getCashSummary = this.getCashSummary.bind(this);
        this.getCashReports = this.getCashReports.bind(this);
        this.exportCashDeposits = this.exportCashDeposits.bind(this);
    }

    // ------------------------------------------------------
    // BRANCH
    // ------------------------------------------------------

    getBranchId(req) {
        return req.branchId ?? null;
    }

    // ------------------------------------------------------
    // COMMON VALIDATION
    // ------------------------------------------------------

    getSessionContext(req) {
        return {
            shopId: req.session.shopId,
            userId: req.session.userId,
            branchId: this.getBranchId(req)
        };
    }

    validSession(shopId, userId) {
        return isValidUuid(shopId) && isValidUuid(userId);
    }

    // ======================================================
    // GET /cash-deposits
    // ======================================================

    async getCashDeposits(req, res) {
        try {
            const { shopId, userId, branchId } = this.getSessionContext(req);

            if (!isValidUuid(shopId)) {
                return res.status(401).render("error", {
                    title: "Session Error",
                    message: "Session invalid. Please log in again."
                });
            }

            // Permissions
            let permissions = getUserPermissions(req);

            if (!permissions.length && isValidUuid(userId)) {
                try {
                    const [rows] = await pool.execute(
                        `SELECT DISTINCT p.slug
                         FROM permissions p
                         LEFT JOIN role_permissions rp
                            ON rp.permission_id = p.id
                         LEFT JOIN users u
                            ON u.role_id = rp.role_id
                            AND u.id = ?
                         LEFT JOIN user_permissions up
                            ON up.permission_id = p.id
                            AND up.user_id = ?
                         WHERE p.status = 'active'
                           AND (u.id IS NOT NULL OR up.user_id IS NOT NULL)`,
                        [userId, userId]
                    );

                    permissions = rows.map(row => row.slug);

                    req.userPermissions = permissions;
                    req.session.permissions = permissions;

                } catch (permissionError) {
                    console.error("Permission load failed:", permissionError);
                }
            }

            // Pagination
            const page = Math.max(
                1,
                parseInt(req.query.page, 10) || 1
            );

            const allowedLimits = [10, 20, 50, 100];

            const requestedLimit = parseInt(req.query.limit, 10) || 20;

            const limit = allowedLimits.includes(requestedLimit)
                ? requestedLimit
                : 20;

            const search = String(req.query.search || "").trim();

            // Filters
            const filters = {
                date_from: req.query.date_from || "",
                date_to: req.query.date_to || "",
                user_id: req.query.user_id || "all",
                status: req.query.status || "all",
                shift: req.query.shift || "all"
            };

            // Sorting
            const sortColumns = {
                date: "c.submission_date",
                user: "u.name",
                total_collected: "c.total_collected",
                submitted_amount: "c.submitted_amount",
                difference: "c.difference",
                status: "c.status",
                payment_method: "c.payment_method"
            };

            const sort = sortColumns[req.query.sort]
                ? req.query.sort
                : "date";

            const sortColumn = sortColumns[sort];

            const order =
                String(req.query.order || "DESC").toUpperCase() === "ASC"
                    ? "ASC"
                    : "DESC";

            // WHERE
            const whereConditions = ["c.shop_id = ?"];
            const params = [shopId];

            if (branchId) {
                whereConditions.push("c.branch_id = ?");
                params.push(branchId);
            }

            if (filters.date_from) {
                whereConditions.push("DATE(c.submission_date) >= ?");
                params.push(filters.date_from);
            }

            if (filters.date_to) {
                whereConditions.push("DATE(c.submission_date) <= ?");
                params.push(filters.date_to);
            }

            if (filters.user_id !== "all") {
                whereConditions.push("c.user_id = ?");
                params.push(filters.user_id);
            }

            if (filters.status !== "all") {
                whereConditions.push("c.status = ?");
                params.push(filters.status);
            }

            if (filters.shift !== "all") {
                whereConditions.push("c.shift = ?");
                params.push(filters.shift);
            }

            if (search) {
                whereConditions.push(`(
                    u.name LIKE ?
                    OR c.notes LIKE ?
                    OR c.reference_number LIKE ?
                    OR c.payment_method LIKE ?
                    OR c.status LIKE ?
                )`);

                const term = `%${search}%`;

                params.push(term, term, term, term, term);
            }

            const whereClause = whereConditions.join(" AND ");

            // Total records
            const [countResult] = await pool.execute(
                `SELECT COUNT(*) AS total
                 FROM user_cash_submission c
                 LEFT JOIN users u ON c.user_id = u.id
                 WHERE ${whereClause}`,
                params
            );

            const totalRecords = Number(countResult[0]?.total) || 0;

            const totalPages = Math.ceil(totalRecords / limit) || 1;

            const safePage = Math.min(page, totalPages);

            const offset = (safePage - 1) * limit;

            // Deposits
            const [deposits] = await pool.execute(
                `SELECT
                    c.id,
                    DATE_FORMAT(c.submission_date, '%Y-%m-%d') AS submission_date,
                    c.total_collected,
                    c.submitted_amount,
                    c.difference,
                    c.notes,
                    c.status,
                    c.shift,
                    c.payment_method,
                    c.reference_number,
                    c.created_at,
                    c.user_id,
                    u.name AS user_name,
                    c.verified_by AS verified_by_id,
                    vu.name AS verified_by_name,
                    c.verified_at,
                    c.rejection_reason,
                    c.branch_id
                 FROM user_cash_submission c
                 LEFT JOIN users u ON c.user_id = u.id
                 LEFT JOIN users vu ON c.verified_by = vu.id
                 WHERE ${whereClause}
                 ORDER BY ${sortColumn} ${order}, c.created_at DESC
                 LIMIT ${limit} OFFSET ${offset}`,
                params
            );

            // Cashier dropdown
            const usersParams = [shopId];

            let usersSql = `
                SELECT id, name
                FROM users
                WHERE shop_id = ?
                  AND status = 'active'
            `;

            if (branchId) {
                usersSql += " AND home_branch_id = ?";
                usersParams.push(branchId);
            }

            usersSql += " ORDER BY name";

            const [users] = await pool.execute(usersSql, usersParams);

            // Today's cash sales
            const todayParams = [shopId];

            let todaySql = `
                SELECT COALESCE(SUM(b.total_amount), 0) AS total
                FROM bills b
                WHERE b.shop_id = ?
                  AND DATE(b.created_at) = CURDATE()
                  AND LOWER(b.payment_method) = 'cash'
            `;

            if (branchId) {
                todaySql += " AND b.branch_id = ?";
                todayParams.push(branchId);
            }

            const [todaySalesResult] = await pool.execute(
                todaySql,
                todayParams
            );

            const todayCollected =
                Number(todaySalesResult[0]?.total) || 0;

            // Monthly summary
            // Collected = ALL deposits
            // Submitted = VERIFIED deposits only
            // Difference = Collected - Verified submitted

            const summaryParams = [shopId];

            let summarySql = `
                SELECT
                    COUNT(*) AS total_deposits,

                    COALESCE(
                        SUM(total_collected),
                        0
                    ) AS total_collected,

                    COALESCE(
                        SUM(
                            CASE
                                WHEN status = 'verified'
                                THEN submitted_amount
                                ELSE 0
                            END
                        ),
                        0
                    ) AS total_submitted,

                    COUNT(
                        CASE WHEN status = 'pending'
                        THEN 1 END
                    ) AS pending_count,

                    COUNT(
                        CASE WHEN status = 'verified'
                        THEN 1 END
                    ) AS verified_count,

                    COUNT(
                        CASE WHEN status = 'rejected'
                        THEN 1 END
                    ) AS rejected_count

                FROM user_cash_submission

                WHERE shop_id = ?
                  AND MONTH(submission_date) = MONTH(CURRENT_DATE())
                  AND YEAR(submission_date) = YEAR(CURRENT_DATE())
            `;

            if (branchId) {
                summarySql += " AND branch_id = ?";
                summaryParams.push(branchId);
            }

            const [summaryResult] = await pool.execute(
                summarySql,
                summaryParams
            );

            const row = summaryResult[0] || {};

            const totalCollected =
                Number(row.total_collected) || 0;

            const totalSubmitted =
                Number(row.total_submitted) || 0;

            const totalDifference =
                totalCollected - totalSubmitted;

            // Active register
            let activeRegister = [];

            if (isValidUuid(userId)) {
                const regParams = [shopId, userId];

                let regSql = `
                    SELECT id, shift_start, opening_balance
                    FROM cash_register
                    WHERE shop_id = ?
                      AND user_id = ?
                      AND status = 'open'
                `;

                if (branchId) {
                    regSql += " AND branch_id = ?";
                    regParams.push(branchId);
                }

                regSql += " ORDER BY shift_start DESC LIMIT 1";

                [activeRegister] = await pool.execute(
                    regSql,
                    regParams
                );
            }

            // Shop
            const [[shop]] = await pool.execute(
                `SELECT name, logo, currency, primary_color, secondary_color
                 FROM shops
                 WHERE id = ?
                 LIMIT 1`,
                [shopId]
            );
            if (shop) {
                shop.logo = shop.logo ? `/uploads/shop_logos/${shop.logo}` : null;
            }

            if (shop?.logo) {
                shop.logo = `/uploads/shop_logos/${shop.logo}`;
            }

            res.render("cash-deposits/index", {
                title: "Cash Deposit Management",

                deposits,
                users,

                filters,
                search,
                sort,
                order,

                todayCollected,

                summary: {
                    total_collected: totalCollected,
                    total_submitted: totalSubmitted,
                    total_difference: totalDifference,

                    pending_count: Number(row.pending_count) || 0,
                    verified_count: Number(row.verified_count) || 0,
                    rejected_count: Number(row.rejected_count) || 0,

                    total_deposits: Number(row.total_deposits) || 0
                },

                activeRegister: activeRegister[0] || null,

                shop: shop || req.shop || {
                    currency: "PKR",
                    name: "My Shop"
                },

                currentPage: safePage,
                totalPages,
                limit,
                totalRecords,

                currentUser: userId,

                hasVerifyPermission: permissions.includes("cash.verify"),
                hasDeletePermission: permissions.includes("cash.delete"),

                success: req.query.success,
                error: req.query.error
            });

        } catch (err) {
            console.error("Cash deposit page error:", err);

            console.error("SQL:", err.sql);
            console.error("SQL Message:", err.sqlMessage);

            res.status(500).render("error", {
                title: "Error",
                message: "Failed to load cash deposits: " + err.message
            });
        }
    }

    // ======================================================
    // POST /cash-deposits
    // ======================================================

    async createCashDeposit(req, res) {
        try {
            const { shopId, userId, branchId } =
                this.getSessionContext(req);

            if (!this.validSession(shopId, userId)) {
                return res.status(401).json({
                    success: false,
                    message: "Session invalid. Please log in again."
                });
            }

            const {
                submission_date,
                total_collected,
                submitted_amount,
                notes,
                shift,
                payment_method,
                reference_number
            } = req.body;

            if (
                !submission_date ||
                total_collected === undefined ||
                submitted_amount === undefined ||
                total_collected === "" ||
                submitted_amount === ""
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Date and amounts are required"
                });
            }

            const totalCollected = Number(total_collected);
            const submittedAmount = Number(submitted_amount);

            if (
                !Number.isFinite(totalCollected) ||
                !Number.isFinite(submittedAmount) ||
                totalCollected < 0 ||
                submittedAmount < 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid deposit amounts"
                });
            }

            if (submittedAmount > totalCollected) {
                return res.status(400).json({
                    success: false,
                    message: "Submitted amount cannot be greater than total collected"
                });
            }

            // Register must be open
            const regParams = [shopId, userId];

            let regSql = `
                SELECT id
                FROM cash_register
                WHERE shop_id = ?
                  AND user_id = ?
                  AND status = 'open'
            `;

            if (branchId) {
                regSql += " AND branch_id = ?";
                regParams.push(branchId);
            }

            regSql += " ORDER BY shift_start DESC LIMIT 1";

            const [register] = await pool.execute(
                regSql,
                regParams
            );

            if (!register.length) {
                return res.status(400).json({
                    success: false,
                    message: "Please open your cash register before submitting a deposit."
                });
            }

            const difference = totalCollected - submittedAmount;

            const id = crypto.randomUUID();

            await pool.execute(
                `INSERT INTO user_cash_submission
                    (
                        id,
                        shop_id,
                        branch_id,
                        user_id,
                        submission_date,
                        total_collected,
                        submitted_amount,
                        difference,
                        notes,
                        shift,
                        payment_method,
                        reference_number
                    )
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    id,
                    shopId,
                    branchId || null,
                    userId,
                    submission_date,
                    totalCollected,
                    submittedAmount,
                    difference,
                    notes || null,
                    shift || "morning",
                    payment_method || "cash",
                    reference_number || null
                ]
            );

            if (req.xhr || req.headers.accept?.includes("json")) {
                return res.json({
                    success: true,
                    message: "Cash deposit saved successfully"
                });
            }

            res.redirect(
                "/cash-deposits?success=Cash deposit saved successfully"
            );

        } catch (err) {
            console.error("Cash deposit save error:", err);

            if (req.xhr || req.headers.accept?.includes("json")) {
                return res.status(500).json({
                    success: false,
                    message: "Failed to save cash deposit: " + err.message
                });
            }

            res.redirect(
                "/cash-deposits?error=Failed to save cash deposit"
            );
        }
    }

    // ======================================================
    // PUT /cash-deposits/:id/verify
    // ======================================================

    async verifyCashDeposit(req, res) {
        try {
            const { shopId, userId, branchId } =
                this.getSessionContext(req);

            if (!this.validSession(shopId, userId)) {
                return res.status(401).json({
                    success: false,
                    message: "Session invalid."
                });
            }

            const { id } = req.params;

            const { status, rejection_reason } = req.body;

            if (!isValidUuid(id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid deposit ID"
                });
            }

            if (!["verified", "rejected"].includes(status)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid deposit status"
                });
            }

            if (
                status === "rejected" &&
                !String(rejection_reason || "").trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Please provide a rejection reason"
                });
            }

            const conditions = [
                "id = ?",
                "shop_id = ?",
                "status = 'pending'"
            ];

            const params = [
                status,
                userId,
                status === "rejected"
                    ? String(rejection_reason).trim()
                    : null,
                id,
                shopId
            ];

            if (branchId) {
                conditions.push("branch_id = ?");
                params.push(branchId);
            }

            const [result] = await pool.execute(
                `UPDATE user_cash_submission
                 SET
                    status = ?,
                    verified_by = ?,
                    verified_at = NOW(),
                    rejection_reason = ?
                 WHERE ${conditions.join(" AND ")}`,
                params
            );

            if (!result.affectedRows) {
                return res.status(404).json({
                    success: false,
                    message: "Deposit not found or already processed"
                });
            }

            res.json({
                success: true,
                message: status === "verified"
                    ? "Deposit verified successfully"
                    : "Deposit rejected successfully"
            });

        } catch (err) {
            console.error("Verify deposit error:", err);

            res.status(500).json({
                success: false,
                message: "Failed to verify deposit: " + err.message
            });
        }
    }

    // ======================================================
    // DELETE /cash-deposits/:id
    // ======================================================

    async deleteCashDeposit(req, res) {
        try {
            const { shopId, branchId } = this.getSessionContext(req);

            if (!isValidUuid(shopId)) {
                return res.status(401).json({
                    success: false,
                    message: "Session invalid."
                });
            }

            const { id } = req.params;

            if (!isValidUuid(id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid deposit ID"
                });
            }

            const conditions = [
                "id = ?",
                "shop_id = ?",
                "status = 'pending'"
            ];

            const params = [id, shopId];

            if (branchId) {
                conditions.push("branch_id = ?");
                params.push(branchId);
            }

            const [result] = await pool.execute(
                `DELETE FROM user_cash_submission
                 WHERE ${conditions.join(" AND ")}`,
                params
            );

            if (!result.affectedRows) {
                return res.status(400).json({
                    success: false,
                    message: "Cannot delete this deposit. It may already be processed or outside your branch."
                });
            }

            res.json({
                success: true,
                message: "Deposit deleted successfully"
            });

        } catch (err) {
            console.error("Delete deposit error:", err);

            res.status(500).json({
                success: false,
                message: "Failed to delete deposit: " + err.message
            });
        }
    }

    // ======================================================
    // POST /cash-deposits/register/open
    // ======================================================

    async openCashRegister(req, res) {
        try {
            const { shopId, userId, branchId } =
                this.getSessionContext(req);

            if (!this.validSession(shopId, userId)) {
                return res.status(401).json({
                    success: false,
                    message: "Session invalid. Please log in again."
                });
            }

            const openingBalance = Number(req.body?.opening_balance);

            if (!Number.isFinite(openingBalance) || openingBalance < 0) {
                return res.status(400).json({
                    success: false,
                    message: "Valid opening balance is required"
                });
            }

            // Shop existence
            const [shopCheck] = await pool.execute(
                "SELECT id FROM shops WHERE id = ? LIMIT 1",
                [shopId]
            );

            if (!shopCheck.length) {
                return res.status(400).json({
                    success: false,
                    message: "Your shop could not be found. Please log in again."
                });
            }

            // Check existing open register
            const conditions = [
                "shop_id = ?",
                "user_id = ?",
                "status = 'open'"
            ];

            const params = [shopId, userId];

            if (branchId) {
                conditions.push("branch_id = ?");
                params.push(branchId);
            }

            const [existing] = await pool.execute(
                `SELECT id
                 FROM cash_register
                 WHERE ${conditions.join(" AND ")}
                 LIMIT 1`,
                params
            );

            if (existing.length) {
                return res.status(400).json({
                    success: false,
                    message: "You already have an open cash register in this branch"
                });
            }

            const newId = crypto.randomUUID();

            await pool.execute(
                `INSERT INTO cash_register
                    (
                        id,
                        shop_id,
                        branch_id,
                        user_id,
                        shift_start,
                        opening_balance,
                        notes
                    )
                 VALUES (?, ?, ?, ?, NOW(), ?, ?)`,
                [
                    newId,
                    shopId,
                    branchId || null,
                    userId,
                    openingBalance,
                    req.body?.notes || null
                ]
            );

            res.json({
                success: true,
                message: "Cash register opened successfully"
            });

        } catch (err) {
            console.error("Open register error:", err);

            res.status(500).json({
                success: false,
                message: "Failed to open cash register: " + err.message
            });
        }
    }

    // ======================================================
    // POST /cash-deposits/register/close
    // ======================================================

    async closeCashRegister(req, res) {
        try {
            const { shopId, userId, branchId } =
                this.getSessionContext(req);

            if (!this.validSession(shopId, userId)) {
                return res.status(401).json({
                    success: false,
                    message: "Session invalid."
                });
            }

            const closingBalance = Number(req.body?.closing_balance);

            if (!Number.isFinite(closingBalance) || closingBalance < 0) {
                return res.status(400).json({
                    success: false,
                    message: "Valid closing balance is required"
                });
            }

            // Find register
            const regConditions = [
                "shop_id = ?",
                "user_id = ?",
                "status = 'open'"
            ];

            const regParams = [shopId, userId];

            if (branchId) {
                regConditions.push("branch_id = ?");
                regParams.push(branchId);
            }

            const [register] = await pool.execute(
                `SELECT id, opening_balance, shift_start
                 FROM cash_register
                 WHERE ${regConditions.join(" AND ")}
                 ORDER BY shift_start DESC
                 LIMIT 1`,
                regParams
            );

            if (!register.length) {
                return res.status(400).json({
                    success: false,
                    message: "No open cash register found"
                });
            }

            const currentRegister = register[0];

            // Cash sales during this register session
            const salesConditions = [
                "shop_id = ?",
                "created_by = ?",
                "created_at >= ?",
                "created_at <= NOW()",
                "LOWER(payment_method) = 'cash'"
            ];

            const salesParams = [
                shopId,
                userId,
                currentRegister.shift_start
            ];

            if (branchId) {
                salesConditions.push("branch_id = ?");
                salesParams.push(branchId);
            }

            const [sales] = await pool.execute(
                `SELECT COALESCE(SUM(GREATEST(0, paid_amount - COALESCE(change_amount, 0))), 0) AS total_sales
                 FROM bills
                 WHERE ${salesConditions.join(" AND ")}`,
                salesParams
            );

            // Only verified deposits reduce the cash drawer balance
            const depositConditions = [
                "shop_id = ?",
                "user_id = ?",
                "submission_date >= ?",
                "submission_date <= NOW()",
                "status = 'verified'"
            ];

            const depositParams = [
                shopId,
                userId,
                currentRegister.shift_start
            ];

            if (branchId) {
                depositConditions.push("branch_id = ?");
                depositParams.push(branchId);
            }

            const [deposits] = await pool.execute(
                `SELECT COALESCE(SUM(submitted_amount), 0) AS total_deposits
                 FROM user_cash_submission
                 WHERE ${depositConditions.join(" AND ")}`,
                depositParams
            );

            const openingBalance =
                Number(currentRegister.opening_balance) || 0;

            const totalSales =
                Number(sales[0]?.total_sales) || 0;

            const totalDeposits =
                Number(deposits[0]?.total_deposits) || 0;

            const expectedBalance =
                openingBalance + totalSales - totalDeposits;

            const difference =
                closingBalance - expectedBalance;

            // Update register
            const updateConditions = [
                "id = ?",
                "shop_id = ?",
                "user_id = ?",
                "status = 'open'"
            ];

            const updateParams = [
                closingBalance,
                expectedBalance,
                difference,
                req.body?.notes || "",
                currentRegister.id,
                shopId,
                userId
            ];

            if (branchId) {
                updateConditions.push("branch_id = ?");
                updateParams.push(branchId);
            }

            const [updateResult] = await pool.execute(
                `UPDATE cash_register
                 SET
                    shift_end = NOW(),
                    closing_balance = ?,
                    expected_balance = ?,
                    difference = ?,
                    status = 'closed',
                    notes = CONCAT(
                        COALESCE(notes, ''),
                        ' ',
                        ?
                    )
                 WHERE ${updateConditions.join(" AND ")}`,
                updateParams
            );

            if (!updateResult.affectedRows) {
                return res.status(400).json({
                    success: false,
                    message: "Register could not be closed. Please refresh and try again."
                });
            }

            res.json({
                success: true,
                message: "Cash register closed successfully",
                opening_balance: openingBalance,
                total_sales: totalSales,
                total_deposits: totalDeposits,
                expected_balance: expectedBalance,
                closing_balance: closingBalance,
                difference
            });

        } catch (err) {
            console.error("Close register error:", err);

            res.status(500).json({
                success: false,
                message: "Failed to close cash register: " + err.message
            });
        }
    }

    // ======================================================
    // GET /cash-deposits/register
    // ======================================================

    async getCashRegister(req, res) {
        try {
            const { shopId, userId, branchId } =
                this.getSessionContext(req);

            if (!this.validSession(shopId, userId)) {
                return res.status(401).render("error", {
                    title: "Session Error",
                    message: "Please log in again."
                });
            }

            // Active register
            const regConditions = [
                "shop_id = ?",
                "user_id = ?",
                "status = 'open'"
            ];

            const regParams = [shopId, userId];

            if (branchId) {
                regConditions.push("branch_id = ?");
                regParams.push(branchId);
            }

            const [activeRegister] = await pool.execute(
                `SELECT id, shift_start, opening_balance, notes
                 FROM cash_register
                 WHERE ${regConditions.join(" AND ")}
                 ORDER BY shift_start DESC
                 LIMIT 1`,
                regParams
            );

            // Today's cash sales
            const salesConditions = [
                "shop_id = ?",
                "created_by = ?",
                "DATE(created_at) = CURDATE()",
                "LOWER(payment_method) = 'cash'"
            ];

            const salesParams = [shopId, userId];

            if (branchId) {
                salesConditions.push("branch_id = ?");
                salesParams.push(branchId);
            }

            const [todaySales] = await pool.execute(
                `SELECT
                    COALESCE(SUM(GREATEST(0, paid_amount - COALESCE(change_amount, 0))), 0) AS total_sales,
                    COUNT(*) AS bill_count
                 FROM bills
                 WHERE ${salesConditions.join(" AND ")}`,
                salesParams
            );

            // Today's verified deposits
            const depositConditions = [
                "shop_id = ?",
                "user_id = ?",
                "DATE(submission_date) = CURDATE()",
                "status = 'verified'"
            ];

            const depositParams = [shopId, userId];

            if (branchId) {
                depositConditions.push("branch_id = ?");
                depositParams.push(branchId);
            }

            const [todayDeposits] = await pool.execute(
                `SELECT
                    COALESCE(SUM(submitted_amount), 0) AS total_deposits,
                    COUNT(*) AS deposit_count
                 FROM user_cash_submission
                 WHERE ${depositConditions.join(" AND ")}`,
                depositParams
            );

            const [[shop]] = await pool.execute(
                `SELECT name, logo, currency
                 FROM shops
                 WHERE id = ?
                 LIMIT 1`,
                [shopId]
            );

            if (shop?.logo) {
                shop.logo = `/uploads/shop_logos/${shop.logo}`;
            }

            res.render("cash-deposits/register", {
                title: "Cash Register",

                activeRegister: activeRegister[0] || null,

                todaySales: todaySales[0],
                todayDeposits: todayDeposits[0],

                shop: shop || req.shop || {
                    currency: "PKR"
                }
            });

        } catch (err) {
            console.error("Cash register page error:", err);

            res.status(500).render("error", {
                title: "Error",
                message: "Failed to load cash register: " + err.message
            });
        }
    }

    // ======================================================
    // GET /cash-deposits/summary
    // ======================================================

    async getCashSummary(req, res) {
        try {
            const { shopId, branchId } =
                this.getSessionContext(req);

            if (!isValidUuid(shopId)) {
                return res.status(401).json({
                    success: false,
                    message: "Session invalid."
                });
            }

            const period = req.query.period || "today";

            let dateCondition;

            switch (period) {
                case "week":
                    dateCondition =
                        "YEARWEEK(submission_date) = YEARWEEK(CURDATE())";
                    break;

                case "month":
                    dateCondition = `
                        MONTH(submission_date) = MONTH(CURRENT_DATE())
                        AND YEAR(submission_date) = YEAR(CURRENT_DATE())
                    `;
                    break;

                default:
                    dateCondition =
                        "DATE(submission_date) = CURDATE()";
            }

            const conditions = [
                "shop_id = ?",
                `(${dateCondition})`
            ];

            const params = [shopId];

            if (branchId) {
                conditions.push("branch_id = ?");
                params.push(branchId);
            }

            const [summary] = await pool.execute(
                `SELECT
                    COUNT(*) AS total_deposits,

                    COALESCE(SUM(total_collected), 0) AS total_collected,

                    COALESCE(
                        SUM(
                            CASE
                                WHEN status = 'verified'
                                THEN submitted_amount
                                ELSE 0
                            END
                        ),
                        0
                    ) AS total_submitted,

                    COUNT(
                        CASE WHEN status = 'pending'
                        THEN 1 END
                    ) AS pending,

                    COUNT(
                        CASE WHEN status = 'verified'
                        THEN 1 END
                    ) AS verified,

                    COUNT(
                        CASE WHEN status = 'rejected'
                        THEN 1 END
                    ) AS rejected

                 FROM user_cash_submission
                 WHERE ${conditions.join(" AND ")}`,
                params
            );

            const row = summary[0];

            const totalCollected =
                Number(row.total_collected) || 0;

            const totalSubmitted =
                Number(row.total_submitted) || 0;

            res.json({
                success: true,

                data: {
                    ...row,

                    total_collected: totalCollected,
                    total_submitted: totalSubmitted,

                    total_difference:
                        totalCollected - totalSubmitted
                }
            });

        } catch (err) {
            console.error("Cash summary error:", err);

            res.status(500).json({
                success: false,
                message: "Failed to get summary: " + err.message
            });
        }
    }

    // ======================================================
    // GET /cash-deposits/reports
    // ======================================================

    async getCashReports(req, res) {
        try {
            const { shopId, branchId } =
                this.getSessionContext(req);

            if (!isValidUuid(shopId)) {
                return res.status(401).render("error", {
                    title: "Session Error",
                    message: "Please log in again."
                });
            }

            const { start_date, end_date, user_id } = req.query;

            const conditions = ["c.shop_id = ?"];
            const params = [shopId];

            if (branchId) {
                conditions.push("c.branch_id = ?");
                params.push(branchId);
            }

            if (start_date && end_date) {
                conditions.push(
                    "DATE(c.submission_date) BETWEEN ? AND ?"
                );
                params.push(start_date, end_date);
            }

            if (user_id && user_id !== "all") {
                conditions.push("c.user_id = ?");
                params.push(user_id);
            }

            const [reports] = await pool.execute(
                `SELECT
                    DATE(c.submission_date) AS date,

                    COUNT(*) AS deposit_count,

                    COALESCE(
                        SUM(c.total_collected),
                        0
                    ) AS total_collected,

                    COALESCE(
                        SUM(
                            CASE
                                WHEN c.status = 'verified'
                                THEN c.submitted_amount
                                ELSE 0
                            END
                        ),
                        0
                    ) AS total_submitted,

                    COALESCE(
                        SUM(c.total_collected),
                        0
                    ) -
                    COALESCE(
                        SUM(
                            CASE
                                WHEN c.status = 'verified'
                                THEN c.submitted_amount
                                ELSE 0
                            END
                        ),
                        0
                    ) AS total_difference,

                    GROUP_CONCAT(DISTINCT u.name) AS users

                 FROM user_cash_submission c

                 LEFT JOIN users u ON c.user_id = u.id

                 WHERE ${conditions.join(" AND ")}

                 GROUP BY DATE(c.submission_date)

                 ORDER BY date DESC

                 LIMIT 30`,
                params
            );

            // Users dropdown
            const usersParams = [shopId];

            let usersSql = `
                SELECT id, name
                FROM users
                WHERE shop_id = ?
                  AND status = 'active'
            `;

            if (branchId) {
                usersSql += " AND home_branch_id = ?";
                usersParams.push(branchId);
            }

            usersSql += " ORDER BY name";

            const [users] = await pool.execute(
                usersSql,
                usersParams
            );

            const [[shop]] = await pool.execute(
                `SELECT name, logo, currency
                 FROM shops
                 WHERE id = ?
                 LIMIT 1`,
                [shopId]
            );

            if (shop?.logo) {
                shop.logo = `/uploads/shop_logos/${shop.logo}`;
            }

            res.render("cash-deposits/reports", {
                title: "Cash Reports",

                reports,
                users,

                shop: shop || req.shop || {
                    currency: "PKR"
                },

                start_date: start_date || "",
                end_date: end_date || "",
                selected_user: user_id || "all"
            });

        } catch (err) {
            console.error("Cash reports error:", err);

            res.status(500).render("error", {
                title: "Error",
                message: "Failed to load cash reports: " + err.message
            });
        }
    }

    // ======================================================
    // GET /cash-deposits/export
    // ======================================================

    async exportCashDeposits(req, res) {
        try {
            const { shopId, branchId } =
                this.getSessionContext(req);

            if (!isValidUuid(shopId)) {
                return res.status(401).json({
                    success: false,
                    message: "Session invalid."
                });
            }

            const { start_date, end_date } = req.query;

            const conditions = ["c.shop_id = ?"];
            const params = [shopId];

            if (branchId) {
                conditions.push("c.branch_id = ?");
                params.push(branchId);
            }

            if (start_date && end_date) {
                conditions.push(
                    "DATE(c.submission_date) BETWEEN ? AND ?"
                );

                params.push(start_date, end_date);
            }

            const [deposits] = await pool.execute(
                `SELECT
                    DATE(c.submission_date) AS 'Date',
                    u.name AS 'User',
                    c.total_collected AS 'Total Collected',
                    c.submitted_amount AS 'Submitted Amount',
                    c.difference AS 'Difference',
                    c.status AS 'Status',
                    c.shift AS 'Shift',
                    c.payment_method AS 'Payment Method',
                    c.reference_number AS 'Reference',
                    c.notes AS 'Notes',
                    c.created_at AS 'Created At'
                 FROM user_cash_submission c
                 LEFT JOIN users u ON c.user_id = u.id
                 WHERE ${conditions.join(" AND ")}
                 ORDER BY c.submission_date DESC`,
                params
            );

            const workbook = new ExcelJS.Workbook();

            const worksheet = workbook.addWorksheet("Cash Deposits");

            const headers = Object.keys(
                deposits[0] || {
                    Date: "",
                    User: "",
                    "Total Collected": "",
                    "Submitted Amount": "",
                    Difference: "",
                    Status: "",
                    Shift: "",
                    "Payment Method": "",
                    Reference: "",
                    Notes: "",
                    "Created At": ""
                }
            );

            worksheet.addRow(headers);

            const headerRow = worksheet.getRow(1);

            headerRow.font = {
                color: { argb: "FFFFFFFF" },
                bold: true
            };

            headerRow.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FF4E73DF" }
            };

            deposits.forEach(deposit => {
                worksheet.addRow(
                    headers.map(header => deposit[header])
                );
            });

            worksheet.columns.forEach(column => {
                let maxLength = 10;

                column.eachCell(
                    { includeEmpty: true },
                    cell => {
                        maxLength = Math.max(
                            maxLength,
                            cell.value
                                ? String(cell.value).length
                                : 10
                        );
                    }
                );

                column.width = Math.min(maxLength + 2, 30);
            });

            res.setHeader(
                "Content-Type",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            );

            res.setHeader(
                "Content-Disposition",
                `attachment; filename=cash_deposits_${format(new Date(), "yyyy-MM-dd")}.xlsx`
            );

            await workbook.xlsx.write(res);

            res.end();

        } catch (err) {
            console.error("Export error:", err);

            if (!res.headersSent) {
                res.status(500).json({
                    success: false,
                    message: "Export failed: " + err.message
                });
            }
        }
    }
}

// ==========================================================
// EXPORT
// ==========================================================

const controller = new CashDepositController();

module.exports = controller;
