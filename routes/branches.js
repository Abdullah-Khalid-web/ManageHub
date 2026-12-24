const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/branchController');
const { requirePermissionOrAdmin } = require('../middleware/roleAuth');

// All branches routes require this middleware
router.use(ctrl.getShopData);

// Page
router.get('/', ctrl.getBranches);

// DataTables
router.post('/datatables', ctrl.datatables);

// CRUD
router.post('/', ctrl.createBranch);
router.get('/:id/edit', ctrl.getBranchForEdit);
router.put('/:id', ctrl.updateBranch);
router.post('/:id/toggle-status', ctrl.toggleStatus);

// Switch
router.post('/switch', ctrl.switchBranch);
router.get('/accessible', ctrl.listAccessible);

// ⭐ Employees management
router.get('/:id/users', ctrl.listBranchUsers);
router.get('/:id/available-users', ctrl.listAvailableUsers);
router.post('/:id/users', ctrl.addUserToBranch);
router.delete('/:id/users/:userId', ctrl.removeUserFromBranch);

module.exports = router;