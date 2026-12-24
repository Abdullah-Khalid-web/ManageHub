// routes/auth/register.js
const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const path    = require('path');

// ⚠️ routes/auth/ se controllers/ tak DO level upar (../../)
const registerController = require('../../controllers/registerController');
const draftController    = require('../../controllers/draftController');

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'public/uploads/shop_logos/'),
    filename:    (req, file, cb) => {
      const safe = `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname)}`;
      cb(null, safe);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/^image\/(png|jpe?g|webp|svg\+xml)$/.test(file.mimetype)) return cb(null, true);
    cb(new Error('Only PNG/JPG/WEBP/SVG logos are allowed'));
  },
});

/* Wizard page */
router.get('/register', registerController.showWizard);

/* Drafts */
router.post('/register/draft',       express.json(), draftController.saveDraft);
router.get('/register/draft/:token', draftController.getDraft);

/* Plans */
router.get('/register/plans',        registerController.fetchPlansByBusinessType);

/* Final submit */
router.post('/register', upload.single('logo'), registerController.register);

/* Success page */
router.get('/payment-success', registerController.paymentSuccess);
module.exports = router;