use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Burn, Mint, Token, TokenAccount, Transfer},
};

use crate::errors::EdufiError;
use crate::state::{StakeRecord, TreasuryVault};

#[derive(Accounts)]
pub struct Redeem<'info> {
    #[account(mut)]
    pub investor: Signer<'info>,

    #[account(
        mut,
        seeds = [TreasuryVault::SEED, treasury_vault.admin.as_ref()],
        bump = treasury_vault.bump,
    )]
    pub treasury_vault: Account<'info, TreasuryVault>,

    pub usdc_mint: Account<'info, Mint>,
    #[account(mut)]
    pub edufi_mint: Account<'info, Mint>,

    /// Investor's USDC destination
    #[account(
        init_if_needed,
        payer = investor,
        associated_token::mint = usdc_mint,
        associated_token::authority = investor,
    )]
    pub investor_usdc_ata: Account<'info, TokenAccount>,

    /// Vault's USDC source
    #[account(
        mut,
        associated_token::mint = usdc_mint,
        associated_token::authority = treasury_vault,
    )]
    pub vault_usdc_ata: Account<'info, TokenAccount>,

    /// Staking pool holds staked EDUFI tokens
    #[account(
        mut,
        associated_token::mint = edufi_mint,
        associated_token::authority = treasury_vault,
    )]
    pub staking_pool_edufi_ata: Account<'info, TokenAccount>,

    #[account(
        mut,
        seeds = [StakeRecord::SEED, investor.key().as_ref()],
        bump = stake_record.bump,
        close = investor,
    )]
    pub stake_record: Account<'info, StakeRecord>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle(ctx: Context<Redeem>, amount: u64) -> Result<()> {
    require!(amount > 0, EdufiError::InsufficientFunds);

    let treasury_vault = &mut ctx.accounts.treasury_vault;
    let stake_record = &mut ctx.accounts.stake_record;

    // Ensure investor is the owner of the stake record
    require_keys_eq!(stake_record.investor, ctx.accounts.investor.key(), EdufiError::NotAuthorized);

    // Make sure they have enough staked balance
    require!(stake_record.staked_amount >= amount, EdufiError::InsufficientFunds);

    // For senior / junior, redemption pulls from the appropriate tranche totals
    match stake_record.tranche {
        crate::state::TrancheType::Senior => {
            require!(
                treasury_vault.total_senior_deposits >= amount,
                EdufiError::InsufficientFunds
            );
            treasury_vault.total_senior_deposits = treasury_vault
                .total_senior_deposits
                .checked_sub(amount)
                .ok_or(EdufiError::InsufficientFunds)?;
        }
        crate::state::TrancheType::Junior => {
            require!(
                treasury_vault.total_junior_deposits >= amount,
                EdufiError::InsufficientFunds
            );
            treasury_vault.total_junior_deposits = treasury_vault
                .total_junior_deposits
                .checked_sub(amount)
                .ok_or(EdufiError::InsufficientFunds)?;
        }
    }

    // Transfer USDC from vault to investor
    let seeds: &[&[u8]] = &[
        TreasuryVault::SEED,
        treasury_vault.admin.as_ref(),
        &[treasury_vault.bump],
    ];
    let signer_seeds = &[seeds];

    let transfer_accounts = Transfer {
        from: ctx.accounts.vault_usdc_ata.to_account_info(),
        to: ctx.accounts.investor_usdc_ata.to_account_info(),
        authority: treasury_vault.to_account_info(),
    };
    let transfer_ctx =
        CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), transfer_accounts, signer_seeds);
    token::transfer(transfer_ctx, amount)?;

    // Burn corresponding EDUFI from the staking pool
    let burn_accounts = Burn {
        mint: ctx.accounts.edufi_mint.to_account_info(),
        from: ctx.accounts.staking_pool_edufi_ata.to_account_info(),
        authority: treasury_vault.to_account_info(),
    };
    let burn_ctx =
        CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), burn_accounts, signer_seeds);
    token::burn(burn_ctx, amount)?;

    // Reduce staked amount; closing handled by attribute when it hits zero
    stake_record.staked_amount = stake_record
        .staked_amount
        .checked_sub(amount)
        .ok_or(EdufiError::InsufficientFunds)?;

    Ok(())
}

