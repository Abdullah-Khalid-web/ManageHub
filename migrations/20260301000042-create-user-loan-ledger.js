'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('user_loan_ledger', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      loan_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'user_loan', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      user_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      transaction_type: { type: Sequelize.ENUM('credit', 'debit'), allowNull: false },
      amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      description: { type: Sequelize.TEXT, allowNull: true },
      payment_method: { type: Sequelize.STRING(50), defaultValue: 'cash' },
      reference_id: { type: Sequelize.DataTypes.UUID, allowNull: true },
      reference_type: { type: Sequelize.ENUM('salary_deduction', 'direct_payment', 'adjustment', 'other'), defaultValue: 'direct_payment' },
      created_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });

    // Trigger for updating User Loan total_paid automatically
    await queryInterface.sequelize.query(`
      CREATE TRIGGER after_loan_ledger_insert
      AFTER INSERT ON user_loan_ledger
      FOR EACH ROW
      BEGIN
          IF NEW.transaction_type = 'debit' THEN
              UPDATE user_loan 
              SET total_paid = total_paid + NEW.amount,
                  status = CASE 
                      WHEN (total_amount - (total_paid + NEW.amount)) <= 0 THEN 'paid'
                      ELSE 'active'
                  END
              WHERE id = NEW.loan_id;
          END IF;
      END;
    `);
  },
  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TRIGGER IF EXISTS after_loan_ledger_insert;');
    await queryInterface.dropTable('user_loan_ledger');
  }
};