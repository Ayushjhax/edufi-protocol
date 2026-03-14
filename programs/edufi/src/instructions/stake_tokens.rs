use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount},
};

use crate::errors::EdufiError;
use crate::state::{StakeRecord, TrancheType, TreasuryVault};

#[derive(Accounts)]
pub struct StakeTokens<'info> {
    #[account(mut)]
    pub investor: Signer<'info>,

    #[account(
        mut,
        seeds = [TreasuryVault::SEED, treasury_vault.admin.as_ref()],
        bump = treasury_vault.bump,
    )]
    pub treasury_vault: Account<'info, TreasuryVault>,

    pub edufi_mint: Account<'info, Mint>,

    #[account(
        mut,
        associated_token::mint = edufi_mint,
        associated_token::authority = investor,
    )]
    pub investor_edufi_ata: Account<'info, TokenAccount>,

    /// Staking pool holds staked EDUFI; authority is the treasury vault PDA
    #[account(
        init_if_needed,
        payer = investor,
        associated_token::mint = edufi_mint,
        associated_token::authority = treasury_vault,
    )]
    pub staking_pool_edufi_ata: Account<'info, TokenAccount>,

    #[account(
        init_if_needed,
        payer = investor,
        seeds = [StakeRecord::SEED, investor.key().as_ref()],
        bump,
        space = StakeRecord::LEN,
    )]
    pub stake_record: Account<'info, StakeRecord>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle(ctx: Context<StakeTokens>, amount: u64, tranche: TrancheType) -> Result<()> {
    require!(amount > 0, EdufiError::InsufficientFunds);
    let stake_record = &mut ctx.accounts.stake_record;

    // Move EDUFI from investor wallet into staking pool
    let cpi_accounts = token::Transfer {
        from: ctx.accounts.investor_edufi_ata.to_account_info(),
        to: ctx.accounts.staking_pool_edufi_ata.to_account_info(),
        authority: ctx.accounts.investor.to_account_info(),
    };
    let cpi_ctx = CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts);
    token::transfer(cpi_ctx, amount)?;

    let clock = Clock::get()?;

    if stake_record.staked_amount == 0 {
        // New record
        let bump = ctx.bumps.stake_record;
        stake_record.investor = ctx.accounts.investor.key();
        stake_record.staked_amount = amount;
        stake_record.tranche = tranche;
        stake_record.staked_at = clock.unix_timestamp;
        stake_record.bump = bump;
    } else {
        // Existing record, ensure same tranche
        require!(stake_record.tranche == tranche, EdufiError::InvalidTranche);
        stake_record.staked_amount = stake_record
            .staked_amount
            .checked_add(amount)
            .ok_or(EdufiError::InsufficientFunds)?;
        stake_record.staked_at = clock.unix_timestamp;
    }

    Ok(())
}

