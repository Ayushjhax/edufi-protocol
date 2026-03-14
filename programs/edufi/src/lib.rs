use anchor_lang::prelude::*;

pub mod errors;
pub mod instructions;
pub mod state;

use crate::instructions::*;
use crate::state::TrancheType;

declare_id!("9E8vaNxjSSRGhpnv9PwjVfBdFjS2QuF5PwiDz6SVAk9N");

#[program]
pub mod edufi {
    use super::*;

    pub fn initialize_vault(ctx: Context<InitializeVault>) -> Result<()> {
        instructions::initialize_vault::handle(ctx)
    }

    pub fn invest(ctx: Context<Invest>, amount: u64, tranche: TrancheType) -> Result<()> {
        instructions::invest::handle(ctx, amount, tranche)
    }

    pub fn stake_tokens(
        ctx: Context<StakeTokens>,
        amount: u64,
        tranche: TrancheType,
    ) -> Result<()> {
        instructions::stake_tokens::handle(ctx, amount, tranche)
    }

    pub fn disburse_to_originator(
        ctx: Context<DisburseToOriginator>,
        amount: u64,
    ) -> Result<()> {
        instructions::disburse::handle(ctx, amount)
    }

    pub fn record_repayment(
        ctx: Context<RecordRepayment>,
        amount: u64,
        interest: u64,
    ) -> Result<()> {
        instructions::record_repayment::handle(ctx, amount, interest)
    }

    pub fn distribute_yield(ctx: Context<DistributeYield>) -> Result<()> {
        instructions::distribute_yield::handle(ctx)
    }

    pub fn redeem(ctx: Context<Redeem>, amount: u64) -> Result<()> {
        instructions::redeem::handle(ctx, amount)
    }
}

#[event]
pub struct InvestmentEvent {
    pub investor: Pubkey,
    pub amount: u64,
    pub tranche: TrancheType,
}

#[event]
pub struct DisbursementEvent {
    pub originator: Pubkey,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct YieldDistributedEvent {
    pub total_principal_distributed: u64,
    pub total_interest_distributed: u64,
}
