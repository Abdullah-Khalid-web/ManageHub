const { pool } = require('../db');
const crypto = require('crypto');

class FeedbackController {

    // ==========================================
    // MIDDLEWARE: shop + branch context
    // ==========================================
    async getShopInfo(req, res, next) {
        if (!req.session.userId) {
            return res.status(401).json({ success: false, message: 'Not authenticated' });
        }

        try {
            const [users] = await pool.execute(
                'SELECT shop_id, home_branch_id FROM users WHERE id = ?',
                [req.session.userId]
            );

            if (users.length === 0 || !users[0].shop_id) {
                return res.status(403).json({ success: false, message: 'Shop not found' });
            }

            req.shopId = users[0].shop_id;

            // Resolve branch: session first, fallback to home_branch_id
            if (!req.session.branchId && users[0].home_branch_id) {
                req.session.branchId = users[0].home_branch_id;
            }

            const hasAllBranches =
                req.session.roleName === 'Super Admin' ||
                (Array.isArray(req.session.permissions) &&
                 req.session.permissions.includes('branches.all'));

            req.branchId = hasAllBranches ? null : (req.session.branchId || null);

            const [shops] = await pool.execute(
                'SELECT * FROM shops WHERE id = ?',
                [req.shopId]
            );

            if (shops.length > 0) {
                req.shop = {
                    id: req.shopId,
                    name: shops[0].name || 'My Shop',
                    logo: shops[0].logo ? `/uploads/shop_logos/${shops[0].logo}` : null,
                    currency: shops[0].currency || 'PKR',
                    primary_color: shops[0].primary_color || '#007bff',
                    secondary_color: shops[0].secondary_color || '#6c757d'
                };
            } else {
                req.shop = {
                    id: req.shopId,
                    name: 'My Shop',
                    logo: null,
                    currency: 'PKR',
                    primary_color: '#007bff',
                    secondary_color: '#6c757d'
                };
            }
            next();
        } catch (err) {
            console.error('Error in getShopInfo middleware:', err);
            res.status(500).json({ success: false, message: 'Server error', details: err.message });
        }
    }

    // ==================== USER PAGE (NOW BRANCH-FILTERED) ====================

async getUserFeedbackPage(req, res) {
    try {
        const page  = parseInt(req.query.page) || 1;
        const limit = 10;
        const offset = (page - 1) * limit;

        const branchFilter = req.branchId ? ' AND f.branch_id = ?' : '';
        const baseParams = [req.shopId, req.session.userId];
        const branchParams = req.branchId ? [req.branchId] : [];

        // 🔥 JOIN branches to get the branch name for each row
        const [feedback] = await pool.execute(
            `SELECT f.id, f.subject, f.message, f.rating, f.status,
                    f.admin_notes, f.admin_reply, f.replied_at,
                    f.created_at, f.updated_at, f.branch_id,
                    b.name  AS branch_name,
                    b.email AS branch_email
             FROM feedback f
             LEFT JOIN branches b ON b.id = f.branch_id
             WHERE f.shop_id = ? AND f.user_id = ?${branchFilter}
             ORDER BY f.created_at DESC
             LIMIT ? OFFSET ?`,
            [...baseParams, ...branchParams, limit, offset]
        );

        const [countResult] = await pool.execute(
            `SELECT COUNT(*) as total FROM feedback f
             WHERE f.shop_id = ? AND f.user_id = ?${branchFilter}`,
            [...baseParams, ...branchParams]
        );
        const total = countResult[0].total;
        const totalPages = Math.ceil(total / limit);

        const [statusCounts] = await pool.execute(
            `SELECT status, COUNT(*) as count FROM feedback f
             WHERE f.shop_id = ? AND f.user_id = ?${branchFilter} GROUP BY status`,
            [...baseParams, ...branchParams]
        );

        const [avgRatingResult] = await pool.execute(
            `SELECT AVG(rating) as avg_rating FROM feedback f
             WHERE f.shop_id = ? AND f.user_id = ?${branchFilter} AND f.rating IS NOT NULL`,
            [...baseParams, ...branchParams]
        );

        const stats = {
            total,
            byStatus: {},
            avgRating: avgRatingResult[0].avg_rating
                ? parseFloat(avgRatingResult[0].avg_rating).toFixed(1)
                : null
        };
        statusCounts.forEach(item => { stats.byStatus[item.status] = item.count; });

        // ============ Branch info for header ============
        let currentBranch   = null;
        let accessibleBranches = [];

        if (req.branchId) {
            const [cb] = await pool.execute(
                `SELECT id, name, email FROM branches
                 WHERE id = ? AND shop_id = ? AND status = 'active' LIMIT 1`,
                [req.branchId, req.shopId]
            );
            currentBranch = cb[0] || null;

            const isOwner = ['Admin', 'Super Admin'].includes(req.session.roleName || '');
            if (isOwner) {
                const [rows] = await pool.execute(
                    `SELECT id, name, email FROM branches
                     WHERE shop_id = ? AND status = 'active'
                     ORDER BY is_main DESC, name ASC`,
                    [req.shopId]
                );
                accessibleBranches = rows;
            } else {
                const [rows] = await pool.execute(
                    `SELECT b.id, b.name, b.email
                     FROM branches b
                     JOIN branch_has_users bu ON bu.branch_id = b.id AND bu.user_id = ?
                     WHERE b.shop_id = ? AND b.status = 'active'
                     ORDER BY bu.is_primary DESC, b.is_main DESC, b.name ASC`,
                    [req.session.userId, req.shopId]
                );
                accessibleBranches = rows;
            }
        }

        res.render('feedback/index', {
            title: 'Feedback',
            feedback: feedback || [],
            stats,
            currentPage: page,
            totalPages,
            shop: req.shop,
            currentBranch,
            accessibleBranches,
            success: req.query.success || null,
            error: req.query.error || null
        });
    } catch (err) {
        console.error('Error loading user feedback page:', err);
        res.status(500).render('error', {
            title: 'Error',
            message: 'An error occurred while loading your feedback'
        });
    }
}

    // ==================== SUBMIT (writes branch_id from session) ====================

    async submitFeedback(req, res) {
        try {
            const { subject, message, rating } = req.body;

            if (!subject || !message) {
                if (req.xhr || req.headers.accept?.includes('json')) {
                    return res.status(400).json({ success: false, message: 'Subject and message are required' });
                }
                return res.redirect('/feedback?error=Subject and message are required');
            }

            if (!req.branchId) {
                if (req.xhr || req.headers.accept?.includes('json')) {
                    return res.status(400).json({
                        success: false,
                        message: 'No active branch context. Please select a branch first.'
                    });
                }
                return res.redirect('/feedback?error=No active branch context');
            }

            const ratingValue = Number(rating);
            const cleanRating = ratingValue >= 1 && ratingValue <= 5 ? ratingValue : null;

            const feedbackId = crypto.randomUUID();

            await pool.execute(
                `INSERT INTO feedback
                    (id, shop_id, branch_id, user_id, subject, message, rating, status, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'new', NOW())`,
                [feedbackId, req.shopId, req.branchId, req.session.userId, subject, message, cleanRating]
            );

            if (req.xhr || req.headers.accept?.includes('json')) {
                return res.json({ success: true, message: 'Feedback submitted successfully! Our team will review it shortly.' });
            }
            res.redirect('/feedback?success=Feedback submitted successfully!');
        } catch (err) {
            console.error('Error submitting feedback:', err);
            if (req.xhr || req.headers.accept?.includes('json')) {
                return res.status(500).json({ success: false, message: 'Failed to submit feedback' });
            }
            res.redirect('/feedback?error=Failed to submit feedback');
        }
    }

    // ==================== RESOLVE (branch-safe via user_id) ====================

    async resolveOwnFeedback(req, res) {
        try {
            const { id } = req.params;

            const [result] = await pool.execute(
                `UPDATE feedback SET status = 'resolved', updated_at = NOW()
                 WHERE id = ? AND shop_id = ? AND user_id = ? AND status NOT IN ('resolved', 'cancelled')`,
                [id, req.shopId, req.session.userId]
            );

            if (result.affectedRows === 0) {
                return res.status(404).json({ success: false, message: 'Feedback not found' });
            }
            res.json({ success: true, message: 'Feedback marked as resolved' });
        } catch (err) {
            console.error('Error resolving feedback:', err);
            res.status(500).json({ success: false, message: 'Failed to update feedback' });
        }
    }

    // ==================== DELETE (branch-safe via user_id) ====================

    async deleteOwnFeedback(req, res) {
        try {
            const { id } = req.params;

            const [result] = await pool.execute(
                `DELETE FROM feedback WHERE id = ? AND shop_id = ? AND user_id = ? AND status != 'cancelled'`,
                [id, req.shopId, req.session.userId]
            );

            if (result.affectedRows === 0) {
                return res.status(404).json({ success: false, message: 'Feedback not found' });
            }
            res.json({ success: true, message: 'Feedback deleted successfully' });
        } catch (err) {
            console.error('Error deleting own feedback:', err);
            res.status(500).json({ success: false, message: 'Failed to delete feedback' });
        }
    }

    // ==================== UPDATE RATING (branch-safe via user_id) ====================

    async updateUserRating(req, res) {
        try {
            const { id } = req.params;
            const ratingValue = Number(req.body.rating);

            if (!(ratingValue >= 1 && ratingValue <= 5)) {
                return res.status(400).json({ success: false, message: 'Rating must be between 1 and 5' });
            }

            const [rows] = await pool.execute(
                `SELECT status, rating FROM feedback
                WHERE id = ? AND shop_id = ? AND user_id = ?`,
                [id, req.shopId, req.session.userId]
            );

            if (rows.length === 0) {
                return res.status(404).json({ success: false, message: 'Request not found' });
            }

            const status = rows[0].status;
            if (!['replied', 'resolved'].includes(status)) {
                return res.status(403).json({
                    success: false,
                    message: 'You can rate only after the admin has responded'
                });
            }

            await pool.execute(
                `UPDATE feedback SET rating = ?, updated_at = NOW()
                WHERE id = ? AND shop_id = ? AND user_id = ?`,
                [ratingValue, id, req.shopId, req.session.userId]
            );

            res.json({
                success: true,
                message: rows[0].rating ? 'Rating updated' : 'Thanks for rating!',
                rating: ratingValue
            });
        } catch (err) {
            console.error('Error updating rating:', err);
            res.status(500).json({ success: false, message: 'Failed to save rating' });
        }
    }

    // ==================== EDIT OWN (branch-safe via user_id) ====================

    async editOwnFeedback(req, res) {
        try {
            const { id } = req.params;
            const { subject, message, rating } = req.body;

            if (!subject || !message) {
                return res.status(400).json({ success: false, message: 'Subject and message are required' });
            }

            const [rows] = await pool.execute(
                `SELECT status FROM feedback WHERE id = ? AND shop_id = ? AND user_id = ?`,
                [id, req.shopId, req.session.userId]
            );

            if (rows.length === 0) {
                return res.status(404).json({ success: false, message: 'Request not found' });
            }

            if (rows[0].status !== 'new') {
                return res.status(403).json({
                    success: false,
                    message: 'This request can no longer be edited because the admin has already responded'
                });
            }

            const ratingValue = Number(rating);
            const cleanRating = ratingValue >= 1 && ratingValue <= 5 ? ratingValue : null;

            await pool.execute(
                `UPDATE feedback
                SET subject = ?, message = ?, rating = ?, updated_at = NOW()
                WHERE id = ? AND shop_id = ? AND user_id = ? AND status = 'new'`,
                [subject, message, cleanRating, id, req.shopId, req.session.userId]
            );

            res.json({ success: true, message: 'Request updated successfully' });
        } catch (err) {
            console.error('Error editing feedback:', err);
            res.status(500).json({ success: false, message: 'Failed to update request' });
        }
    }
}

module.exports = new FeedbackController();