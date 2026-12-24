'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('user_cash_submission', {
      id: { type: Sequelize.DataTypes.UUID, primaryKey: true },
      shop_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'shops', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      user_id: {
        type: Sequelize.DataTypes.UUID, allowNull: false,
        references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      },
      submission_date: { type: Sequelize.DATEONLY, allowNull: false },
      total_collected: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      submitted_amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
      
      // FIX: Ye line delete kar di hai kyunki niche ALTER table se generate ho rahi hai
      // difference: { type: Sequelize.VIRTUAL }, 

      status: { type: Sequelize.ENUM('pending', 'verified', 'rejected'), defaultValue: 'pending' },
      verified_by: {
        type: Sequelize.DataTypes.UUID, allowNull: true,
        references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
      },
      verified_at: { type: Sequelize.DATE, allowNull: true },
      rejection_reason: { type: Sequelize.TEXT, allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      shift: { type: Sequelize.STRING(50), defaultValue: 'morning' },
      payment_method: { type: Sequelize.STRING(50), defaultValue: 'cash' },
      reference_number: { type: Sequelize.STRING(100), allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
    });

    // Adding GENERATED ALWAYS AS column for difference manually via raw query
    await queryInterface.sequelize.query(
      "ALTER TABLE user_cash_submission ADD COLUMN difference DECIMAL(12,2) GENERATED ALWAYS AS (total_collected - submitted_amount) STORED;"
    );
  },
  async down(queryInterface) {
    await queryInterface.dropTable('user_cash_submission');
  }
};