use anchor_lang::prelude::*;

#[account]
pub struct TreasuryVault {
    pub admin: Pubkey,
    pub usdc_mint: Pubkey,
    pub edufi_mint: Pubkey,
    pub total_senior_deposits: u64,
    pub total_junior_deposits: u64,
    /// Accumulated interest in the vault (in smallest units)
    pub repayment_pool: u64,
    pub bump: u8,
}

impl TreasuryVault {
    pub const SEED: &'static [u8] = b"treasury_vault";

    pub const LEN: usize = 8  // discriminator
        + 32 // admin
        + 32 // usdc_mint
        + 32 // edufi_mint
        + 8 // total_senior_deposits
        + 8 // total_junior_deposits
        + 8 // repayment_pool (interest pool)
        + 1; // bump
}

