use anchor_lang::prelude::*;

#[error_code]
pub enum EdufiError {
    #[msg("Caller is not authorized to perform this action")]
    NotAuthorized,
    #[msg("Insufficient funds for this operation")]
    InsufficientFunds,
    #[msg("Invalid tranche type")]
    InvalidTranche,
    #[msg("Position already fully redeemed")]
    AlreadyRedeemed,
    #[msg("Treasury vault not initialized")]
    VaultNotInitialized,
}

