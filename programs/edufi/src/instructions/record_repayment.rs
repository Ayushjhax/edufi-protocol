use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount},
};

use crate::errors::EdufiError;
use crate::state::{DisbursementRecord, RepaymentRecord, TreasuryVault};

#[derive(Accounts)]
pub struct RecordRepayment<'info> {
    #[account(mut)]
    pub revenue_manager: Signer<'info>,

    #[account(
        mut,
        seeds = [TreasuryVault::SEED, treasury_vault.admin.as_ref()],
        bump = treasury_vault.bump,
    )]
    pub treasury_vault: Account<'info, TreasuryVault>,

    pub usdc_mint: Account<'info, Mint>,

    #[account(
        mut,
        associated_token::mint = usdc_mint,
        associated_token::authority = treasury_vault,
    )]
    pub vault_usdc_ata: Account<'info, TokenAccount>,

    /// Revenue manager's USDC source for repayment in this demo
    #[account(
        mut,
        associated_token::mint = usdc_mint,
        associated_token::authority = revenue_manager,
    )]
    pub revenue_manager_usdc_ata: Account<'info, TokenAccount>,

    #[account(
        mut,
        seeds = [DisbursementRecord::SEED, disbursement_record.originator.as_ref()],
        bump,
    )]
    pub disbursement_record: Account<'info, DisbursementRecord>,

    #[account(
        init,
        payer = revenue_manager,
        seeds = [RepaymentRecord::SEED, treasury_vault.key().as_ref()],
        bump,
        space = RepaymentRecord::LEN,
    )]
    pub repayment_record: Account<'info, RepaymentRecord>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle(ctx: Context<RecordRepayment>, amount: u64, interest: u64) -> Result<()> {
    let treasury_vault = &mut ctx.accounts.treasury_vault;

    require_keys_eq!(
        ctx.accounts.revenue_manager.key(),
        treasury_vault.admin,
        EdufiError::NotAuthorized
    );

    require!(amount > 0, EdufiError::InsufficientFunds);

    // In this demo, transfer principal + interest from revenue manager back into the vault
    let total = amount
        .checked_add(interest)
        .ok_or(EdufiError::InsufficientFunds)?;

    let cpi_accounts = token::Transfer {
        from: ctx.accounts.revenue_manager_usdc_ata.to_account_info(),
        to: ctx.accounts.vault_usdc_ata.to_account_info(),
        authority: ctx.accounts.revenue_manager.to_account_info(),
    };
    let cpi_ctx = CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts);
    token::transfer(cpi_ctx, total)?;

    let clock = Clock::get()?;

    let repayment = &mut ctx.accounts.repayment_record;
    repayment.principal = amount;
    repayment.interest = interest;
    repayment.received_at = clock.unix_timestamp;

    // Track available interest to distribute
    treasury_vault.repayment_pool = treasury_vault
        .repayment_pool
        .checked_add(interest)
        .ok_or(EdufiError::InsufficientFunds)?;

    // Mark disbursement as repaid
    let disb = &mut ctx.accounts.disbursement_record;
    disb.repaid = true;

    Ok(())
}

