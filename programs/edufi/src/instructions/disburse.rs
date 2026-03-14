use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount},
};

use crate::errors::EdufiError;
use crate::state::{DisbursementRecord, TreasuryVault};
use crate::DisbursementEvent;

#[derive(Accounts)]
pub struct DisburseToOriginator<'info> {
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

    /// Originator wallet (receives USDC)
    /// CHECK: simple recipient account
    pub originator: UncheckedAccount<'info>,

    #[account(
        init_if_needed,
        payer = revenue_manager,
        associated_token::mint = usdc_mint,
        associated_token::authority = originator,
    )]
    pub originator_usdc_ata: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = revenue_manager,
        seeds = [DisbursementRecord::SEED, originator.key().as_ref()],
        bump,
        space = DisbursementRecord::LEN,
    )]
    pub disbursement_record: Account<'info, DisbursementRecord>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle(ctx: Context<DisburseToOriginator>, amount: u64) -> Result<()> {
    let treasury_vault = &ctx.accounts.treasury_vault;

    // Only admin (acts as revenue manager) can disburse
    require_keys_eq!(
        ctx.accounts.revenue_manager.key(),
        treasury_vault.admin,
        EdufiError::NotAuthorized
    );

    require!(amount > 0, EdufiError::InsufficientFunds);

    // Transfer USDC from vault to originator
    let cpi_accounts = token::Transfer {
        from: ctx.accounts.vault_usdc_ata.to_account_info(),
        to: ctx.accounts.originator_usdc_ata.to_account_info(),
        authority: treasury_vault.to_account_info(),
    };

    let seeds: &[&[u8]] = &[
        TreasuryVault::SEED,
        treasury_vault.admin.as_ref(),
        &[treasury_vault.bump],
    ];
    let signer_seeds = &[seeds];

    let cpi_ctx =
        CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, signer_seeds);
    token::transfer(cpi_ctx, amount)?;

    let clock = Clock::get()?;
    let record = &mut ctx.accounts.disbursement_record;
    record.originator = ctx.accounts.originator.key();
    record.amount = amount;
    record.timestamp = clock.unix_timestamp;
    record.repaid = false;

    emit!(DisbursementEvent {
        originator: record.originator,
        amount,
        timestamp: record.timestamp,
    });

    Ok(())
}

