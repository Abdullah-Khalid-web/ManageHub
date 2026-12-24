const { pool } = require('../db');

const MIN_STOCK = 5;

/* ===============================
   RENDER DASHBOARD PAGE
================================ */
exports.renderDashboard = async (req, res) => {
  try {
    res.render('dashboard');
  } catch (err) {
    console.error(err);
    res.status(500).send('Dashboard load failed');
  }
};

/* ===============================
   DASHBOARD STATS
================================ */
exports.getStats = async (req, res) => {
  try {
    const shopId = req.session.shopId || null;

    const [[products]] = await pool.execute(
      `SELECT COUNT(*) count FROM products 
       WHERE shop_id = ?`,
      [shopId]
    );

    const [[employees]] = await pool.execute(
      `SELECT COUNT(*) count FROM users 
       WHERE shop_id = ?`,
      [shopId]
    );

    const [[sales]] = await pool.execute(
      `SELECT IFNULL(SUM(total_amount),0) total
       FROM bills
       WHERE shop_id = ?
       AND DATE(created_at) = CURDATE()`,
      [shopId]
    );

    const [[lowStock]] = await pool.execute(
      `SELECT COUNT(*) count
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       WHERE i.shop_id = ?
       AND i.current_quantity < ?`,
      [shopId, MIN_STOCK]
    );

    res.json({
      totalProducts: products.count,
      totalEmployees: employees.count,
      todaySales: sales.total,
      lowStockItems: lowStock.count
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Stats failed' });
  }
};

/* ===============================
   RECENT SALES
================================ */
exports.getRecentSales = async (req, res) => {
  try {
    const shopId = req.session.shopId || null;

    const [rows] = await pool.execute(
      `SELECT 
         b.id,
         b.bill_number,
         b.total_amount,
         b.created_at,
         b.customer_name
       FROM bills b
       WHERE b.shop_id = ?
       ORDER BY b.created_at DESC
       LIMIT 5`,
      [shopId]
    );

    const formattedRows = rows.map(row => ({
      id: row.id,
      bill_number: row.bill_number,
      totalAmount: parseFloat(row.total_amount),
      createdAt: row.created_at,
      customer_name: row.customer_name || 'Walk-in Customer'
    }));

    res.json(formattedRows);
  } catch (err) {
    console.error('Error fetching recent sales:', err);
    res.status(500).json({ error: 'Recent sales failed', details: err.message });
  }
};

/* ===============================
   LOW STOCK
================================ */
exports.getLowStock = async (req, res) => {
  try {
    const shopId = req.session.shopId || null;

    const [rows] = await pool.execute(
      `SELECT 
         p.id,
         p.name,
         COALESCE(i.current_quantity, 0) as current_quantity,
         p.sku
       FROM products p
       LEFT JOIN inventory i ON p.id = i.product_id
       WHERE p.shop_id = ?
       AND COALESCE(i.current_quantity, 0) < ?
       ORDER BY COALESCE(i.current_quantity, 0) ASC
       LIMIT 5`,
      [shopId, MIN_STOCK]
    );

    res.json(rows);
  } catch (err) {
    console.error('Error fetching low stock:', err);
    res.status(500).json({ error: 'Low stock failed', details: err.message });
  }
};

/* ===============================
   SALES GRAPH
================================ */
exports.getSalesGraph = async (req, res) => {
  try {
    const shopId = req.session.shopId || null;
    const { days = 7, startDate, endDate, type = 'sales' } = req.query;

    let query = '';
    let params = [shopId];

    if (startDate && endDate) {
      switch(type) {
        case 'expenses':
          query = `SELECT DATE(expense_date) as date, COALESCE(SUM(amount), 0) as total FROM expenses WHERE shop_id = ? AND expense_date BETWEEN ? AND ? GROUP BY DATE(expense_date) ORDER BY date`;
          params.push(startDate, endDate);
          break;
        case 'users':
          query = `SELECT DATE(created_at) as date, COUNT(*) as total FROM users WHERE shop_id = ? AND created_at BETWEEN ? AND ? GROUP BY DATE(created_at) ORDER BY date`;
          params.push(startDate, endDate);
          break;
        case 'products':
          query = `SELECT DATE(created_at) as date, COUNT(*) as total FROM products WHERE shop_id = ? AND created_at BETWEEN ? AND ? GROUP BY DATE(created_at) ORDER BY date`;
          params.push(startDate, endDate);
          break;
        case 'suppliers':
          query = `SELECT DATE(created_at) as date, COUNT(*) as total FROM suppliers WHERE shop_id = ? AND created_at BETWEEN ? AND ? GROUP BY DATE(created_at) ORDER BY date`;
          params.push(startDate, endDate);
          break;
        default: // sales
          query = `SELECT DATE(created_at) as date, COALESCE(SUM(total_amount), 0) as total FROM bills WHERE shop_id = ? AND created_at BETWEEN ? AND ? GROUP BY DATE(created_at) ORDER BY date`;
          params.push(startDate, endDate);
      }
    } else {
      switch(type) {
        case 'expenses':
          query = `SELECT DATE(expense_date) as date, COALESCE(SUM(amount), 0) as total FROM expenses WHERE shop_id = ? AND expense_date >= CURDATE() - INTERVAL ? DAY GROUP BY DATE(expense_date) ORDER BY date`;
          params.push(days);
          break;
        case 'users':
          query = `SELECT DATE(created_at) as date, COUNT(*) as total FROM users WHERE shop_id = ? AND created_at >= CURDATE() - INTERVAL ? DAY GROUP BY DATE(created_at) ORDER BY date`;
          params.push(days);
          break;
        case 'products':
          query = `SELECT DATE(created_at) as date, COUNT(*) as total FROM products WHERE shop_id = ? AND created_at >= CURDATE() - INTERVAL ? DAY GROUP BY DATE(created_at) ORDER BY date`;
          params.push(days);
          break;
        case 'suppliers':
          query = `SELECT DATE(created_at) as date, COUNT(*) as total FROM suppliers WHERE shop_id = ? AND created_at >= CURDATE() - INTERVAL ? DAY GROUP BY DATE(created_at) ORDER BY date`;
          params.push(days);
          break;
        default: // sales
          query = `SELECT DATE(created_at) as date, COALESCE(SUM(total_amount), 0) as total FROM bills WHERE shop_id = ? AND created_at >= CURDATE() - INTERVAL ? DAY GROUP BY DATE(created_at) ORDER BY date`;
          params.push(days);
      }
    }

    const [rows] = await pool.execute(query, params);
    
    const formattedRows = rows.map(row => ({
      date: new Date(row.date).toISOString().split('T')[0],
      total: parseFloat(row.total)
    }));

    res.json(formattedRows);
  } catch (err) {
    console.error('Error fetching graph data:', err);
    res.status(500).json({ error: 'Graph failed', details: err.message });
  }
};

/* ===============================
   DAILY SUMMARY
================================ */
exports.getDailySummary = async (req, res) => {
  try {
    const shopId = req.session.shopId || null;

    const [[sales]] = await pool.execute(
      `SELECT IFNULL(SUM(total_amount),0) as todaySales, COUNT(*) as totalTransactions
       FROM bills
       WHERE shop_id = ? AND DATE(created_at) = CURDATE()`,
      [shopId]
    );

    const [topProducts] = await pool.execute(
      `SELECT p.name, SUM(bi.quantity) as quantity
       FROM bill_items bi
       JOIN bills b ON b.id = bi.bill_id
       JOIN products p ON p.id = bi.product_id
       WHERE b.shop_id = ? AND DATE(b.created_at) = CURDATE()
       GROUP BY p.id
       ORDER BY quantity DESC LIMIT 5`,
      [shopId]
    );

    const [[lowStock]] = await pool.execute(
      `SELECT COUNT(*) as count 
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       WHERE i.shop_id = ? AND i.current_quantity < ?`,
      [shopId, MIN_STOCK]
    );

    res.json({
      todaySales: sales.todaySales,
      totalTransactions: sales.totalTransactions,
      topProducts: topProducts,
      lowStockItems: lowStock.count
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Daily summary failed' });
  }
};

/* ===============================
   RECENT ACTIVITY
================================ */
exports.getActivity = async (req, res) => {
  try {
    const shopId = req.session.shopId || null;
    const activities = [];
    
    const [recentBills] = await pool.execute(
      `SELECT 'sale' as type, CONCAT('New sale #', bill_number, ' - ', customer_name, ' for ', FORMAT(total_amount, 0)) as description, created_at as timestamp
       FROM bills WHERE shop_id = ? ORDER BY created_at DESC LIMIT 5`,
      [shopId]
    );
    
    const [recentProducts] = await pool.execute(
      `SELECT 'product' as type, CONCAT('New product added: ', name) as description, created_at as timestamp
       FROM products WHERE shop_id = ? ORDER BY created_at DESC LIMIT 3`,
      [shopId]
    );
    
    const [recentUsers] = await pool.execute(
      `SELECT 'user' as type, CONCAT('New employee added: ', name) as description, created_at as timestamp
       FROM users WHERE shop_id = ? ORDER BY created_at DESC LIMIT 3`,
      [shopId]
    );
    
    const [recentStock] = await pool.execute(
      `SELECT 'inventory' as type, CONCAT('Stock updated for product: ', p.name, ' - Quantity: ', si.quantity) as description, si.created_at as timestamp
       FROM stock_in si JOIN products p ON p.id = si.product_id
       WHERE si.shop_id = ? ORDER BY si.created_at DESC LIMIT 3`,
      [shopId]
    );
    
    activities.push(...recentBills, ...recentProducts, ...recentUsers, ...recentStock);
    activities.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    
    res.json(activities.slice(0, 10));
  } catch (err) {
    console.error('Error fetching activities:', err);
    res.json([
      { type: 'sale', description: 'Recent sales activity', timestamp: new Date() },
      { type: 'product', description: 'Products added recently', timestamp: new Date(Date.now() - 3600000) }
    ]);
  }
};

/* ===============================
   REORDER PRODUCT
================================ */
exports.reorderProduct = async (req, res) => {
  try {
    const { productId, quantity } = req.body;
    const shopId = req.session.shopId;
    const userId = req.session.userId;

    if (!productId) {
      return res.status(400).json({ error: 'Product ID required' });
    }

    const [products] = await pool.execute(
      `SELECT p.name, p.sku, i.current_quantity, i.min_stock_level
       FROM products p LEFT JOIN inventory i ON p.id = i.product_id
       WHERE p.id = ? AND p.shop_id = ?`,
      [productId, shopId]
    );

    if (products.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const product = products[0];
    const reorderQuantity = quantity || (product.min_stock_level * 2) || 50;

    const stockInId = require('uuid').v4();
    
    await pool.execute(
      `INSERT INTO stock_in (id, shop_id, product_id, quantity, unit_price, buying_price, selling_price, total_buying_value, notes, received_by, created_at)
       VALUES (?, ?, ?, ?,
       (SELECT last_buying_price FROM inventory WHERE product_id = ?),
       (SELECT last_buying_price FROM inventory WHERE product_id = ?),
       (SELECT selling_price FROM inventory WHERE product_id = ?),
       (SELECT last_buying_price FROM inventory WHERE product_id = ?) * ?,
       'Auto reorder due to low stock', ?, NOW())`,
      [stockInId, shopId, productId, reorderQuantity, productId, productId, productId, productId, reorderQuantity, userId]
    );

    await pool.execute(
      `UPDATE inventory SET current_quantity = COALESCE(current_quantity, 0) + ?, updated_at = NOW() WHERE product_id = ? AND shop_id = ?`,
      [reorderQuantity, productId, shopId]
    );

    res.json({ 
      success: true, 
      message: `Reorder request submitted for ${product.name}. Quantity: ${reorderQuantity}` 
    });
  } catch (err) {
    console.error('Error processing reorder:', err);
    res.status(500).json({ error: 'Failed to process reorder' });
  }
};

/* ===============================
   SUBSCRIPTION NOTICE (FIXED)
================================ */
exports.getSubscriptionNotice = async (req, res) => {
  try {
    const shopId = req.session.shopId;
    
    // Naye columns (plan_name_snapshot, ends_at) use kiye hain
    const [rows] = await pool.execute(
      `SELECT plan_name_snapshot AS plan_name, ends_at, DATEDIFF(ends_at, CURDATE()) AS days_remaining
       FROM subscriptions
       WHERE shop_id = ? AND status = 'active'
       ORDER BY ends_at DESC
       LIMIT 1`,
      [shopId]
    );

    if (!rows.length) {
      return res.json({ show: true, type: 'warning', message: 'No active subscription found. Choose a plan to keep all features enabled.' });
    }

    const sub = rows[0];
    if (sub.days_remaining <= 7) {
      return res.json({
        show: true,
        type: sub.days_remaining <= 2 ? 'danger' : 'warning',
        message: `${sub.plan_name} subscription expires in ${sub.days_remaining} day${sub.days_remaining === 1 ? '' : 's'}.`
      });
    }

    res.json({ show: false });
  } catch (err) {
    console.error('Subscription notice failed:', err);
    res.json({ show: false });
  }
};

/* ===============================
   BUSINESS SUGGESTIONS
================================ */
exports.getBusinessSuggestions = async (req, res) => {
  try {
    const shopId = req.session.shopId;
    const [[sales]] = await pool.execute(
      `SELECT COALESCE(SUM(total_amount),0) AS month_sales, COUNT(*) AS bill_count
       FROM bills
       WHERE shop_id = ? AND created_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)`,
      [shopId]
    );
    const [[expenses]] = await pool.execute(
      `SELECT COALESCE(SUM(amount),0) AS month_expenses
       FROM expenses
       WHERE shop_id = ? AND expense_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)`,
      [shopId]
    );
    const [[lowStock]] = await pool.execute(
      `SELECT COUNT(*) AS count
       FROM products p
       LEFT JOIN inventory i ON p.id = i.product_id
       WHERE p.shop_id = ? AND COALESCE(i.current_quantity, 0) < ?`,
      [shopId, MIN_STOCK]
    );
    const [[employees]] = await pool.execute(
      `SELECT COUNT(*) AS count FROM users WHERE shop_id = ? AND status = 'active'`,
      [shopId]
    );

    const revenue = parseFloat(sales.month_sales || 0);
    const cost = parseFloat(expenses.month_expenses || 0);
    const margin = revenue > 0 ? Math.round(((revenue - cost) / revenue) * 100) : 0;

    const suggestions = [
      {
        area: 'Sales Growth',
        action: sales.bill_count < 20
          ? 'Run a simple weekly offer on your fastest-moving products to increase repeat visits.'
          : 'Bundle top-selling products with slower items to lift average bill value.',
        metric: `${sales.bill_count || 0} bills in 30 days`
      },
      {
        area: 'Inventory',
        action: lowStock.count > 0
          ? 'Restock low-quantity items first and set reorder levels for products that sell every week.'
          : 'Stock levels look stable. Review dead stock and discount items with no recent movement.',
        metric: `${lowStock.count || 0} low-stock items`
      },
      {
        area: 'Finance',
        action: margin < 20
          ? 'Review purchase prices and non-essential expenses; your current margin needs protection.'
          : 'Margin is healthy. Reserve a fixed percentage of profit for growth and emergency cash.',
        metric: `${margin}% estimated margin`
      },
      {
        area: 'Employees & Customers',
        action: employees.count > 0
          ? 'Track cashier performance and customer feedback weekly, then coach staff on the biggest complaint theme.'
          : 'Add employee records so payroll, responsibility, and performance become easier to manage.',
        metric: `${employees.count || 0} active employees`
      },
      {
        area: 'Operations & Risk',
        action: 'Use daily cash deposit checks, subscription alerts, and feedback replies to keep compliance and communication visible.',
        metric: 'Daily review recommended'
      }
    ];

    res.json({ success: true, suggestions });
  } catch (err) {
    console.error('Business suggestions failed:', err);
    res.status(500).json({ success: false, message: 'Unable to load business suggestions' });
  }
};
