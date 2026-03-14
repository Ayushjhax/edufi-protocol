import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createMint,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { expect } from "chai";
import { Edufi } from "../target/types/edufi";

const USDC_DECIMALS = 6;
const USDC_UNIT = 10 ** USDC_DECIMALS;

// ─── helpers ─────────────────────────────────────────────────────────────────

function stakeRecordPda(investor: PublicKey, programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("stake"), investor.toBuffer()],
    programId
  )[0];
}

function disbursementRecordPda(
  originatorKey: PublicKey,
  programId: PublicKey
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("disbursement"), originatorKey.toBuffer()],
    programId
  )[0];
}

// ─────────────────────────────────────────────────────────────────────────────

describe("EduFi Protocol", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.Edufi as Program<Edufi>;
  const connection = provider.connection;

  // Actors
  const admin = anchor.web3.Keypair.generate();
  const alice = anchor.web3.Keypair.generate(); // Senior 5000 USDC
  const bob = anchor.web3.Keypair.generate(); // Senior 5000 USDC
  const charlie = anchor.web3.Keypair.generate(); // Junior 3000 USDC
  const diana = anchor.web3.Keypair.generate(); // Junior 3000 USDC
  const originator = anchor.web3.Keypair.generate();
  const badActor = anchor.web3.Keypair.generate();

  const edufiMintKp = anchor.web3.Keypair.generate();
  let usdcMint: PublicKey;

  // PDAs derived once
  const [treasuryVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("treasury_vault"), admin.publicKey.toBuffer()],
    program.programId
  );

  const [repaymentRecordPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("repayment"), treasuryVaultPda.toBuffer()],
    program.programId
  );

  // ── setup ──────────────────────────────────────────────────────────────────

  before(async () => {
    // Airdrop SOL to everyone
    const actors = [admin, alice, bob, charlie, diana, originator, badActor];
    for (const kp of actors) {
      const sig = await connection.requestAirdrop(kp.publicKey, 4e9);
      await connection.confirmTransaction(sig, "confirmed");
    }

    // Create mock USDC mint (admin is mint authority)
    usdcMint = await createMint(
      connection,
      admin,
      admin.publicKey,
      null,
      USDC_DECIMALS
    );

    // Create USDC ATAs and fund each investor
    const investorFunding: [anchor.web3.Keypair, number][] = [
      [alice, 5000 * USDC_UNIT],
      [bob, 5000 * USDC_UNIT],
      [charlie, 3000 * USDC_UNIT],
      [diana, 3000 * USDC_UNIT],
    ];
    for (const [kp, amount] of investorFunding) {
      const ata = await getOrCreateAssociatedTokenAccount(
        connection,
        kp,
        usdcMint,
        kp.publicKey
      );
      await mintTo(connection, admin, usdcMint, ata.address, admin, amount);
    }

    // Fund admin with USDC to cover repayment: 16000 principal + 160 interest
    const adminAta = await getOrCreateAssociatedTokenAccount(
      connection,
      admin,
      usdcMint,
      admin.publicKey
    );
    await mintTo(
      connection,
      admin,
      usdcMint,
      adminAta.address,
      admin,
      16160 * USDC_UNIT
    );
  });

  // ── Test 1: Vault initializes with correct state ───────────────────────────

  it("initializes the vault with correct state", async () => {
    await program.methods
      .initializeVault()
      .accounts({
        admin: admin.publicKey,
        usdcMint,
        edufiMint: edufiMintKp.publicKey,
        treasuryVault: treasuryVaultPda,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([admin, edufiMintKp])
      .rpc();

    const vault = await program.account.treasuryVault.fetch(treasuryVaultPda);
    expect(vault.admin.toBase58()).to.eq(admin.publicKey.toBase58());
    expect(vault.usdcMint.toBase58()).to.eq(usdcMint.toBase58());
    expect(vault.edufiMint.toBase58()).to.eq(
      edufiMintKp.publicKey.toBase58()
    );
    expect(vault.totalSeniorDeposits.toNumber()).to.eq(0);
    expect(vault.totalJuniorDeposits.toNumber()).to.eq(0);
    expect(vault.repaymentPool.toNumber()).to.eq(0);
  });

  // ── Invest helper ──────────────────────────────────────────────────────────

  async function invest(
    investor: anchor.web3.Keypair,
    amount: number,
    tranche: { senior: Record<string, never> } | { junior: Record<string, never> }
  ) {
    const investorUsdcAta = getAssociatedTokenAddressSync(
      usdcMint,
      investor.publicKey
    );
    const investorEdufiAta = getAssociatedTokenAddressSync(
      edufiMintKp.publicKey,
      investor.publicKey
    );
    const vaultUsdcAta = getAssociatedTokenAddressSync(
      usdcMint,
      treasuryVaultPda,
      true
    );

    await program.methods
      .invest(new BN(amount), tranche)
      .accounts({
        investor: investor.publicKey,
        treasuryVault: treasuryVaultPda,
        usdcMint,
        edufiMint: edufiMintKp.publicKey,
        investorUsdcAta,
        vaultUsdcAta,
        investorEdufiAta,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([investor])
      .rpc();
  }

  // ── Test 2: Senior investor deposits and receives 1:1 EDUFI ────────────────

  it("senior investor (Alice) deposits 5000 USDC and receives 1:1 EDUFI", async () => {
    const amount = 5000 * USDC_UNIT;
    await invest(alice, amount, { senior: {} });

    const vault = await program.account.treasuryVault.fetch(treasuryVaultPda);
    expect(vault.totalSeniorDeposits.toNumber()).to.eq(amount);

    const aliceEdufiAta = getAssociatedTokenAddressSync(
      edufiMintKp.publicKey,
      alice.publicKey
    );
    const edufiBal = await connection.getTokenAccountBalance(aliceEdufiAta);
    expect(edufiBal.value.amount).to.eq(amount.toString());
  });

  // ── Test 3: Junior investor deposits and receives 1:1 EDUFI ────────────────

  it("junior investor (Charlie) deposits 3000 USDC and receives 1:1 EDUFI", async () => {
    const amount = 3000 * USDC_UNIT;
    // Bob also invests Senior so totals are realistic
    await invest(bob, 5000 * USDC_UNIT, { senior: {} });
    await invest(charlie, amount, { junior: {} });

    const vault = await program.account.treasuryVault.fetch(treasuryVaultPda);
    expect(vault.totalSeniorDeposits.toNumber()).to.eq(10000 * USDC_UNIT);
    expect(vault.totalJuniorDeposits.toNumber()).to.eq(amount);

    const charlieEdufiAta = getAssociatedTokenAddressSync(
      edufiMintKp.publicKey,
      charlie.publicKey
    );
    const edufiBal = await connection.getTokenAccountBalance(charlieEdufiAta);
    expect(edufiBal.value.amount).to.eq(amount.toString());
  });

  // ── Test 4: Staking records are created correctly ──────────────────────────

  it("staking records are created correctly for all investors", async () => {
    // Diana still needs to invest
    await invest(diana, 3000 * USDC_UNIT, { junior: {} });

    async function stake(
      investor: anchor.web3.Keypair,
      amount: number,
      tranche: { senior: Record<string, never> } | { junior: Record<string, never> }
    ) {
      const investorEdufiAta = getAssociatedTokenAddressSync(
        edufiMintKp.publicKey,
        investor.publicKey
      );
      const stakingPoolEdufiAta = getAssociatedTokenAddressSync(
        edufiMintKp.publicKey,
        treasuryVaultPda,
        true
      );
      const stakeRecord = stakeRecordPda(investor.publicKey, program.programId);

      await program.methods
        .stakeTokens(new BN(amount), tranche)
        .accounts({
          investor: investor.publicKey,
          treasuryVault: treasuryVaultPda,
          edufiMint: edufiMintKp.publicKey,
          investorEdufiAta,
          stakingPoolEdufiAta,
          stakeRecord,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([investor])
        .rpc();
    }

    await stake(alice, 5000 * USDC_UNIT, { senior: {} });
    await stake(bob, 5000 * USDC_UNIT, { senior: {} });
    await stake(charlie, 3000 * USDC_UNIT, { junior: {} });
    await stake(diana, 3000 * USDC_UNIT, { junior: {} });

    // Verify Alice's record
    const aliceRecord = await program.account.stakeRecord.fetch(
      stakeRecordPda(alice.publicKey, program.programId)
    );
    expect(aliceRecord.investor.toBase58()).to.eq(alice.publicKey.toBase58());
    expect(aliceRecord.stakedAmount.toNumber()).to.eq(5000 * USDC_UNIT);
    expect(aliceRecord.tranche).to.deep.eq({ senior: {} });

    // Verify Charlie's record
    const charlieRecord = await program.account.stakeRecord.fetch(
      stakeRecordPda(charlie.publicKey, program.programId)
    );
    expect(charlieRecord.investor.toBase58()).to.eq(
      charlie.publicKey.toBase58()
    );
    expect(charlieRecord.stakedAmount.toNumber()).to.eq(3000 * USDC_UNIT);
    expect(charlieRecord.tranche).to.deep.eq({ junior: {} });

    // Verify staking pool holds all 16000 EDUFI
    const stakingPoolEdufiAta = getAssociatedTokenAddressSync(
      edufiMintKp.publicKey,
      treasuryVaultPda,
      true
    );
    const poolBal = await connection.getTokenAccountBalance(stakingPoolEdufiAta);
    expect(poolBal.value.amount).to.eq((16000 * USDC_UNIT).toString());
  });

  // ── Test 5: Only revenue manager can disburse ──────────────────────────────

  it("rejects disbursement from unauthorized signer", async () => {
    const vaultUsdcAta = getAssociatedTokenAddressSync(
      usdcMint,
      treasuryVaultPda,
      true
    );
    const originatorUsdcAta = getAssociatedTokenAddressSync(
      usdcMint,
      originator.publicKey
    );
    const disbRecord = disbursementRecordPda(
      originator.publicKey,
      program.programId
    );

    try {
      await program.methods
        .disburseToOriginator(new BN(1 * USDC_UNIT))
        .accounts({
          revenueManager: badActor.publicKey,
          treasuryVault: treasuryVaultPda,
          usdcMint,
          vaultUsdcAta,
          originator: originator.publicKey,
          originatorUsdcAta,
          disbursementRecord: disbRecord,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([badActor])
        .rpc();
      expect.fail("Expected NotAuthorized error");
    } catch (err: any) {
      expect(err.message).to.include("NotAuthorized");
    }
  });

  // ── Test 6: Repayment is recorded correctly ────────────────────────────────

  it("admin disburses 16000 USDC to originator then repayment is recorded correctly", async () => {
    const disburseAmount = 16000 * USDC_UNIT;
    const principal = 16000 * USDC_UNIT;
    const interest = 160 * USDC_UNIT; // 1% of 16000

    const vaultUsdcAta = getAssociatedTokenAddressSync(
      usdcMint,
      treasuryVaultPda,
      true
    );
    const originatorUsdcAta = getAssociatedTokenAddressSync(
      usdcMint,
      originator.publicKey
    );
    const adminUsdcAta = getAssociatedTokenAddressSync(
      usdcMint,
      admin.publicKey
    );
    const disbRecord = disbursementRecordPda(
      originator.publicKey,
      program.programId
    );

    // Step 1: Admin disburses to originator
    await program.methods
      .disburseToOriginator(new BN(disburseAmount))
      .accounts({
        revenueManager: admin.publicKey,
        treasuryVault: treasuryVaultPda,
        usdcMint,
        vaultUsdcAta,
        originator: originator.publicKey,
        originatorUsdcAta,
        disbursementRecord: disbRecord,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([admin])
      .rpc();

    const disbursementRecord =
      await program.account.disbursementRecord.fetch(disbRecord);
    expect(disbursementRecord.amount.toNumber()).to.eq(disburseAmount);
    expect(disbursementRecord.repaid).to.eq(false);

    const origBal = await connection.getTokenAccountBalance(originatorUsdcAta);
    expect(origBal.value.amount).to.eq(disburseAmount.toString());

    // Step 2: Record repayment (admin transfers principal + interest back to vault)
    await program.methods
      .recordRepayment(new BN(principal), new BN(interest))
      .accounts({
        revenueManager: admin.publicKey,
        treasuryVault: treasuryVaultPda,
        usdcMint,
        vaultUsdcAta,
        revenueManagerUsdcAta: adminUsdcAta,
        disbursementRecord: disbRecord,
        repaymentRecord: repaymentRecordPda,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([admin])
      .rpc();

    const repRecord =
      await program.account.repaymentRecord.fetch(repaymentRecordPda);
    expect(repRecord.principal.toNumber()).to.eq(principal);
    expect(repRecord.interest.toNumber()).to.eq(interest);

    const vault = await program.account.treasuryVault.fetch(treasuryVaultPda);
    expect(vault.repaymentPool.toNumber()).to.eq(interest);

    // Disbursement marked as repaid
    const updatedDisb =
      await program.account.disbursementRecord.fetch(disbRecord);
    expect(updatedDisb.repaid).to.eq(true);
  });

  // ── Test 7 & 8: distribute_yield ──────────────────────────────────────────

  it("senior tranche is unchanged and junior tranche receives 1% APY after distribute_yield", async () => {
    const vaultBefore = await program.account.treasuryVault.fetch(
      treasuryVaultPda
    );
    const seniorBefore = vaultBefore.totalSeniorDeposits.toNumber();
    const juniorBefore = vaultBefore.totalJuniorDeposits.toNumber();
    const repPoolBefore = vaultBefore.repaymentPool.toNumber();

    await program.methods
      .distributeYield()
      .accounts({
        revenueManager: admin.publicKey,
        treasuryVault: treasuryVaultPda,
        repaymentRecord: repaymentRecordPda,
      })
      .signers([admin])
      .rpc();

    const vaultAfter = await program.account.treasuryVault.fetch(
      treasuryVaultPda
    );

    // Senior tranche: 0% APY — unchanged
    expect(vaultAfter.totalSeniorDeposits.toNumber()).to.eq(
      seniorBefore,
      "senior deposits must stay the same"
    );

    // Junior tranche: 1% APY (100 bps)
    const expectedInterest = Math.floor((juniorBefore * 100) / 10_000);
    expect(vaultAfter.totalJuniorDeposits.toNumber()).to.eq(
      juniorBefore + expectedInterest,
      "junior deposits must grow by 1%"
    );

    // Repayment pool drained by the distributed interest
    expect(vaultAfter.repaymentPool.toNumber()).to.eq(
      repPoolBefore - expectedInterest
    );
  });

  // ── Test 9: Redeem burns EDUFI and returns correct USDC ───────────────────

  it("redeem: burns EDUFI and returns correct USDC to all investors", async () => {
    const vaultUsdcAta = getAssociatedTokenAddressSync(
      usdcMint,
      treasuryVaultPda,
      true
    );
    const stakingPoolEdufiAta = getAssociatedTokenAddressSync(
      edufiMintKp.publicKey,
      treasuryVaultPda,
      true
    );

    async function redeem(investor: anchor.web3.Keypair, amount: number) {
      const investorUsdcAta = getAssociatedTokenAddressSync(
        usdcMint,
        investor.publicKey
      );
      const stakeRecord = stakeRecordPda(investor.publicKey, program.programId);

      await program.methods
        .redeem(new BN(amount))
        .accounts({
          investor: investor.publicKey,
          treasuryVault: treasuryVaultPda,
          usdcMint,
          edufiMint: edufiMintKp.publicKey,
          investorUsdcAta,
          vaultUsdcAta,
          stakingPoolEdufiAta,
          stakeRecord,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([investor])
        .rpc();
    }

    // Record USDC balances before redemption
    async function usdcBalance(kp: anchor.web3.Keypair): Promise<number> {
      const ata = getAssociatedTokenAddressSync(usdcMint, kp.publicKey);
      const bal = await connection.getTokenAccountBalance(ata);
      return Number(bal.value.amount);
    }

    const aliceBefore = await usdcBalance(alice);
    const bobBefore = await usdcBalance(bob);
    const charlieBefore = await usdcBalance(charlie);
    const dianaBefore = await usdcBalance(diana);

    // Senior investors redeem their full 5000 USDC stake
    await redeem(alice, 5000 * USDC_UNIT);
    await redeem(bob, 5000 * USDC_UNIT);

    // Junior investors redeem their full 3000 USDC stake
    await redeem(charlie, 3000 * USDC_UNIT);
    await redeem(diana, 3000 * USDC_UNIT);

    // Alice & Bob get back exactly 5000 USDC each (0% APY)
    expect(await usdcBalance(alice) - aliceBefore).to.eq(5000 * USDC_UNIT);
    expect(await usdcBalance(bob) - bobBefore).to.eq(5000 * USDC_UNIT);

    // Charlie & Diana get back their 3000 USDC principal
    // (the 60 USDC interest accrued in total_junior_deposits stays in the vault
    //  as a protocol reserve, since stake_record.staked_amount tracks original deposit)
    expect(await usdcBalance(charlie) - charlieBefore).to.eq(3000 * USDC_UNIT);
    expect(await usdcBalance(diana) - dianaBefore).to.eq(3000 * USDC_UNIT);

    // EDUFI staking pool should be fully burned (balance = 0)
    const poolBal = await connection.getTokenAccountBalance(stakingPoolEdufiAta);
    expect(poolBal.value.amount).to.eq("0");

    // Vault retains the 60 USDC junior interest (1% of 6000)
    const vaultBal = await connection.getTokenAccountBalance(vaultUsdcAta);
    expect(Number(vaultBal.value.amount)).to.be.gte(60 * USDC_UNIT);
  });
});
