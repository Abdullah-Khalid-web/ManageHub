const { pool } = require('../db');

exports.checkModuleAccess = (requiredModule) => {
  const requiredModules = [...new Set(Array.isArray(requiredModule) ? requiredModule : [requiredModule])];
  if (!requiredModules.length) throw new Error('At least one module is required.');
  const placeholders = requiredModules.map(() => '?').join(', ');

  return async (req, res, next) => {
    try {
      // 1. Super Admin & Admin bypass
      if (req.session.roleName === 'Super Admin' ) {
        return next();
      }

      const shopId = req.session.shopId;
      if (!shopId) {
        return res.status(403).send('Shop not found in session.');
      }

      // ========================================================
      // NAYA CHECK: Business Type Allowed?
      // ========================================================
      const [btRows] = await pool.execute(
        `SELECT bt.id, bt.name 
         FROM shops s
         JOIN business_types bt ON s.business_type_id = bt.id
         WHERE s.id = ? LIMIT 1`,
        [shopId]
      );

      if (btRows.length === 0) {
        return res.status(403).send('Business type not found.');
      }

      const businessTypeId = btRows[0].id;

      // Check karo ke required module is business type ke liye allowed hai ya nahi
      const [allowedByBT] = await pool.execute(
        `SELECT m.slug FROM business_type_modules btm
         JOIN modules m ON btm.module_id = m.id
         WHERE btm.business_type_id = ? AND m.slug IN (${placeholders})`,
        [businessTypeId, ...requiredModules]
      );

      // Agar business type hi is module ko support nahi karta, toh block karo
      if (allowedByBT.length === 0) {
        console.log(`❌ Access Denied: Business Type ${businessTypeId} does not support any of "${requiredModules.join('", "')}"`);
        
        return res.status(403).render('error', {
          title: 'Access Denied',
          message: `This feature is not available for your business type. Please contact support.`,
          error: null
        });
      }

      // ========================================================
      // 2. Plan Features Check (Subscription)
      // ========================================================
      console.log(`🔍 Checking Access for Module: "${requiredModules.join('", "')}" | Shop ID: ${shopId}`);

      const [allowedRows] = await pool.execute(
        `SELECT DISTINCT m.slug FROM subscriptions sub
         JOIN plan_features pf ON sub.plan_id = pf.plan_id
         JOIN modules m ON pf.module_id = m.id
         JOIN business_type_modules btm ON btm.module_id = m.id AND btm.business_type_id = ?
         WHERE sub.shop_id = ? 
           AND m.slug IN (${placeholders})
           AND pf.enabled = 1
           AND sub.status = 'active'
         LIMIT 1`,
        [businessTypeId, shopId, ...requiredModules]
      );

      const businessModules = new Set(allowedByBT.map(row => row.slug));
      if (allowedRows.some(row => businessModules.has(row.slug))) {
        console.log(`✅ Access Granted for ${requiredModules.join(' or ')}`);
        return next();
      }

      // 3. Admin Override Check
      try {
        const [overrideRows] = await pool.execute(
          `SELECT DISTINCT m.slug FROM tenant_feature_overrides tfo
           JOIN modules m ON tfo.module_id = m.id
           WHERE tfo.shop_id = ? AND m.slug IN (${placeholders}) AND tfo.enabled = 1
             AND (tfo.expires_at IS NULL OR tfo.expires_at > NOW())`,
          [shopId, ...requiredModules]
        );
        if (overrideRows.some(row => businessModules.has(row.slug))) {
          console.log(`✅ Access Granted via Override for ${requiredModules.join(' or ')}`);
          return next();
        }
      } catch (overrideErr) {
        console.log('Override check skipped:', overrideErr.message);
      }

      // 4. Access Denied (Plan mein feature nahi hai)
      console.log(`❌ Access Denied for ${requiredModules.join(' or ')} - Feature not in plan`);
      
      return res.status(403).render('error', {
        title: 'Access Denied',
        message: `Your current subscription plan does not include any of these features: ${requiredModules.join(', ')}. Please upgrade your plan.`,
        error: null
      });

    } catch (err) {
      console.error('❌ Entitlement Check DB Error:', err);
      return next(); 
    }
  };
};