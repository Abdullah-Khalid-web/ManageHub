// routes/register.js
const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const path    = require('path');

const registerController = require('../controllers/registerController');
const draftController    = require('../controllers/draftController');


// Logo upload (memory me rakho, DB/disk par step 5 par jayega)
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

/* ---------- WIZARD PAGE ---------- */
router.get('/register', registerController.showWizard);

/* ---------- SERVER DRAFTS (resume support) ---------- */
router.post('/register/draft',        express.json(), draftController.saveDraft);
router.get('/register/draft/:token',  draftController.getDraft);

/* ---------- PUBLIC PLAN DATA (business type ke hisaab se) ---------- */
router.get('/register/plans',         registerController.fetchPlansByBusinessType);

/* ---------- FINAL SUBMIT ---------- */
router.post('/register', upload.single('logo'), registerController.register);

/* ---------- RESULT PAGES ---------- */
router.get('/payment-success', registerController.paymentSuccess);

module.exports = router;