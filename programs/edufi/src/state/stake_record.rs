use anchor_lang::prelude::*;

use crate::state::TrancheType;

#[account]
pub struct StakeRecord {
    pub investor: Pubkey,
    pub staked_amount: u64,
    pub tranche: TrancheType,
    pub staked_at: i64,
    pub bump: u8,
}

impl StakeRecord {
    pub const SEED: &'static [u8] = b"stake";

    pub const LEN: usize = 8  // discriminator
        + 32 // investor
        + 8 // staked_amount
        + 1 // tranche enum (repr as u8)
        + 8 // staked_at
        + 1; // bump
}

