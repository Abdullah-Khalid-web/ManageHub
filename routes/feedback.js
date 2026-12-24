const express = require('express');
const router = express.Router();
const feedbackController = require('../controllers/feedbackController');
const { isAuthenticated } = require('../middleware/auth');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

// Apply shop info middleware to all routes
router.use(feedbackController.getShopInfo.bind(feedbackController));

// ==================== USER ROUTES ====================
// Single consolidated page: list + stats + submit modal + view modal
router.get('/', isAuthenticated, feedbackController.getUserFeedbackPage.bind(feedbackController));

// Legacy redirects (in case old links exist somewhere)
router.get('/submit', isAuthenticated, (req, res) => res.redirect('/feedback'));
router.get('/new',    isAuthenticated, (req, res) => res.redirect('/feedback'));

// Actions used by the single page (unchanged)
router.post('/submit',         isAuthenticated, feedbackController.submitFeedback.bind(feedbackController));
router.post('/:id/resolve',    isAuthenticated, feedbackController.resolveOwnFeedback.bind(feedbackController));
router.post('/:id/delete',     isAuthenticated, feedbackController.deleteOwnFeedback.bind(feedbackController));
router.put('/:id/rate', isAuthenticated, feedbackController.updateUserRating.bind(feedbackController));
router.put('/:id/edit', isAuthenticated, feedbackController.editOwnFeedback.bind(feedbackController));

module.exports = router;