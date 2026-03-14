use anchor_lang::prelude::*;

pub mod treasury_vault;
pub mod stake_record;
pub mod repayment_record;

pub use repayment_record::*;
pub use stake_record::*;
pub use treasury_vault::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq)]
pub enum TrancheType {
    Senior,
    Junior,
}

