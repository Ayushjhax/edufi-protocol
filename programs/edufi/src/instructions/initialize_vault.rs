use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token};

use crate::state::TreasuryVault;

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    /// Mock USDC mint (existing)
    pub usdc_mint: Account<'info, Mint>,

    /// EDUFI mint created for this protocol
    #[account(
        init,
        payer = admin,
        mint::decimals = 6,
        mint::authority = treasury_vault,
    )]
    pub edufi_mint: Account<'info, Mint>,

    #[account(
        init,
        payer = admin,
        seeds = [TreasuryVault::SEED, admin.key().as_ref()],
        bump,
        space = TreasuryVault::LEN,
    )]
    pub treasury_vault: Account<'info, TreasuryVault>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

pub fn handle(ctx: Context<InitializeVault>) -> Result<()> {
    let vault = &mut ctx.accounts.treasury_vault;

    let bump = ctx.bumps.treasury_vault;

    vault.admin = ctx.accounts.admin.key();
    vault.usdc_mint = ctx.accounts.usdc_mint.key();
    vault.edufi_mint = ctx.accounts.edufi_mint.key();
    vault.total_senior_deposits = 0;
    vault.total_junior_deposits = 0;
    vault.repayment_pool = 0;
    vault.bump = bump;

    Ok(())
}

