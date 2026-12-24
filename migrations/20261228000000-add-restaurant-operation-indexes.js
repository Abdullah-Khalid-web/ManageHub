'use strict';

const INDEXES = [
  ['restaurant_tables', ['shop_id', 'branch_id', 'status'], 'idx_restaurant_tables_shop_branch_status'],
  ['restaurant_menu_items', ['shop_id', 'branch_id', 'is_available'], 'idx_restaurant_menu_items_shop_branch_available'],
  ['restaurant_orders', ['shop_id', 'branch_id', 'status', 'created_at'], 'idx_restaurant_orders_shop_branch_status_created'],
  ['restaurant_orders', ['shop_id', 'branch_id', 'created_at'], 'idx_restaurant_orders_shop_branch_created'],
  ['restaurant_order_items', ['shop_id', 'order_id', 'created_at'], 'idx_restaurant_order_items_shop_order_created'],
  ['restaurant_order_payments', ['shop_id', 'order_id', 'created_at'], 'idx_restaurant_payments_shop_order_created'],
  ['restaurant_order_payments', ['shop_id', 'created_at', 'order_id'], 'idx_restaurant_payments_shop_created_order'],
  ['restaurant_shifts', ['shop_id', 'branch_id', 'status', 'opened_at'], 'idx_restaurant_shifts_shop_branch_status_opened'],
  ['raw_material_stock_movements', ['shop_id', 'reference_type', 'reference_id', 'movement_type'], 'idx_raw_movements_shop_reference_type_id'],
];

module.exports = {
  async up(queryInterface) {
    for (const [table, fields, name] of INDEXES) {
      await queryInterface.addIndex(table, fields, { name });
    }
  },

  async down(queryInterface) {
    for (const [table, , name] of [...INDEXES].reverse()) {
      await queryInterface.removeIndex(table, name);
    }
  },
};
