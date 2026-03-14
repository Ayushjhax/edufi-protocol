use anchor_lang::prelude::*;

#[account]
pub struct DisbursementRecord {
    pub originator: Pubkey,
    pub amount: u64,
    pub timestamp: i64,
    pub repaid: bool,
}

impl DisbursementRecord {
    pub const SEED: &'static [u8] = b"disbursement";

    pub const LEN: usize = 8  // discriminator
        + 32 // originator
        + 8 // amount
        + 8 // timestamp
        + 1; // repaid
}

#[account]
pub struct RepaymentRecord {
    pub principal: u64,
    pub interest: u64,
    pub received_at: i64,
}

impl RepaymentRecord {
    pub const SEED: &'static [u8] = b"repayment";

    pub const LEN: usize = 8  // discriminator
        + 8 // principal
        + 8 // interest
        + 8; // received_at
}

