use anchor_lang::prelude::*;

use crate::errors::EdufiError;
use crate::state::{RepaymentRecord, TreasuryVault};
use crate::YieldDistributedEvent;

/// For simplicity, yield distribution adjusts tranche totals based on a fixed APY:
/// - Senior tranche: principal only (no interest added)
/// - Junior tranche: principal + 1% APY (100 bps), paid from repayment_pool
#[derive(Accounts)]
pub struct DistributeYield<'info> {
    #[account(mut)]
    pub revenue_manager: Signer<'info>,

    #[account(
        mut,
        seeds = [TreasuryVault::SEED, treasury_vault.admin.as_ref()],
        bump = treasury_vault.bump,
    )]
    pub treasury_vault: Account<'info, TreasuryVault>,

    #[account(
        mut,
        seeds = [RepaymentRecord::SEED, treasury_vault.key().as_ref()],
        bump,
    )]
    pub repayment_record: Account<'info, RepaymentRecord>,
}

pub fn handle(ctx: Context<DistributeYield>) -> Result<()> {
    let treasury_vault = &mut ctx.accounts.treasury_vault;

    require_keys_eq!(
        ctx.accounts.revenue_manager.key(),
        treasury_vault.admin,
        EdufiError::NotAuthorized
    );

    // 1% APY expressed in basis points
    const JUNIOR_APY_BPS: u64 = 100;

    let junior_principal = treasury_vault.total_junior_deposits;

    // Interest owed to junior tranche
    let junior_interest = junior_principal
        .checked_mul(JUNIOR_APY_BPS)
        .ok_or(EdufiError::InsufficientFunds)?
        .checked_div(10_000)
        .ok_or(EdufiError::InsufficientFunds)?;

    // Ensure we have enough interest accumulated
    require!(
        junior_interest <= treasury_vault.repayment_pool,
        EdufiError::InsufficientFunds
    );

    // Senior gets principal only (no change to their total)
    let _senior_principal = treasury_vault.total_senior_deposits;

    // Junior tranche principal grows by interest; this is what they'll be able to redeem
    treasury_vault.total_junior_deposits = junior_principal
        .checked_add(junior_interest)
        .ok_or(EdufiError::InsufficientFunds)?;

    // Deduct interest used from the repayment pool
    treasury_vault.repayment_pool = treasury_vault
        .repayment_pool
        .checked_sub(junior_interest)
        .ok_or(EdufiError::InsufficientFunds)?;

    // Mark distribution as complete by zeroing out interest on the repayment record
    let repayment = &mut ctx.accounts.repayment_record;
    let total_principal = repayment.principal;
    let total_interest = repayment.interest;
    repayment.interest = 0;

    emit!(YieldDistributedEvent {
        total_principal_distributed: total_principal,
        total_interest_distributed: total_interest,
    });

    Ok(())
}

