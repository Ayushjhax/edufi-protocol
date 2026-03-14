use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount},
};

use crate::errors::EdufiError;
use crate::state::{TrancheType, TreasuryVault};
use crate::InvestmentEvent;

#[derive(Accounts)]
pub struct Invest<'info> {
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

    #[account(
        mut,
        associated_token::mint = usdc_mint,
        associated_token::authority = investor,
    )]
    pub investor_usdc_ata: Account<'info, TokenAccount>,

    #[account(
        init_if_needed,
        payer = investor,
        associated_token::mint = usdc_mint,
        associated_token::authority = treasury_vault,
    )]
    pub vault_usdc_ata: Account<'info, TokenAccount>,

    #[account(
        init_if_needed,
        payer = investor,
        associated_token::mint = edufi_mint,
        associated_token::authority = investor,
    )]
    pub investor_edufi_ata: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle(ctx: Context<Invest>, amount: u64, tranche: TrancheType) -> Result<()> {
    require!(amount > 0, EdufiError::InsufficientFunds);

    let treasury_vault = &mut ctx.accounts.treasury_vault;

    // Transfer USDC from investor to vault
    let cpi_accounts = token::Transfer {
        from: ctx.accounts.investor_usdc_ata.to_account_info(),
        to: ctx.accounts.vault_usdc_ata.to_account_info(),
        authority: ctx.accounts.investor.to_account_info(),
    };
    let cpi_ctx = CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts);
    token::transfer(cpi_ctx, amount)?;

    // Mint 1:1 EDUFI tokens to investor
    let seeds: &[&[u8]] = &[
        TreasuryVault::SEED,
        treasury_vault.admin.as_ref(),
        &[treasury_vault.bump],
    ];
    let signer_seeds = &[seeds];

    let cpi_accounts = token::MintTo {
        mint: ctx.accounts.edufi_mint.to_account_info(),
        to: ctx.accounts.investor_edufi_ata.to_account_info(),
        authority: treasury_vault.to_account_info(),
    };
    let cpi_ctx =
        CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, signer_seeds);
    token::mint_to(cpi_ctx, amount)?;

    match tranche {
        TrancheType::Senior => {
            treasury_vault.total_senior_deposits = treasury_vault
                .total_senior_deposits
                .checked_add(amount)
                .ok_or(EdufiError::InsufficientFunds)?;
        }
        TrancheType::Junior => {
            treasury_vault.total_junior_deposits = treasury_vault
                .total_junior_deposits
                .checked_add(amount)
                .ok_or(EdufiError::InsufficientFunds)?;
        }
    }

    emit!(InvestmentEvent {
        investor: ctx.accounts.investor.key(),
        amount,
        tranche,
    });

    Ok(())
}

