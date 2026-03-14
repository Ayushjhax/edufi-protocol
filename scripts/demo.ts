import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  createMint,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Edufi } from "../target/types/edufi";

const USDC_DECIMALS = 6;
const USDC_UNIT = 10 ** USDC_DECIMALS;

const investors = [
  { name: "Alice", tranche: { senior: {} } as any, amount: 5000n * BigInt(USDC_UNIT) },
  { name: "Bob", tranche: { senior: {} } as any, amount: 5000n * BigInt(USDC_UNIT) },
  { name: "Charlie", tranche: { junior: {} } as any, amount: 3000n * BigInt(USDC_UNIT) },
  { name: "Diana", tranche: { junior: {} } as any, amount: 3000n * BigInt(USDC_UNIT) },
];

async function main() {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.Edufi as Program<Edufi>;

  const admin = Keypair.generate();
  const revenueManager = admin; // admin acts as revenue manager in this demo
  const originator = Keypair.generate();

  const connection = provider.connection;

  // 1. Airdrop SOL to all keypairs
  const investorKeypairs = investors.map(() => Keypair.generate());
  const allWallets = [admin, revenueManager, originator, ...investorKeypairs];
  for (const kp of allWallets) {
    const sig = await connection.requestAirdrop(kp.publicKey, 2 * anchor.web3.LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig);
  }

  // Attach concrete keypairs to investors
  investors.forEach((inv, idx) => {
    (inv as any).kp = investorKeypairs[idx];
  });

  // 2. Create mock USDC mint and mint balances to investors and revenue manager
  const usdcMint = await createMint(connection, admin, admin.publicKey, null, USDC_DECIMALS);

  // Mint USDC to each investor
  for (const inv of investors as any[]) {
    const kp: Keypair = inv.kp;
    const ata = await getOrCreateAssociatedTokenAccount(connection, admin, usdcMint, kp.publicKey);
    await mintTo(
      connection,
      admin,
      usdcMint,
      ata.address,
      admin.publicKey,
      Number(inv.amount) // safe: < 2^53
    );
  }

  // Mint enough USDC to revenue manager to cover repayment principal + interest
  const revenueManagerUsdcAta = await getOrCreateAssociatedTokenAccount(
    connection,
    admin,
    usdcMint,
    revenueManager.publicKey
  );
  const totalDisbursement = 14_000n * BigInt(USDC_UNIT);
  const interest = 140n * BigInt(USDC_UNIT);
  const repaymentTotal = totalDisbursement + interest;
  await mintTo(
    connection,
    admin,
    usdcMint,
    revenueManagerUsdcAta.address,
    admin.publicKey,
    Number(repaymentTotal)
  );

  // Derive treasury vault PDA
  const [treasuryVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("treasury_vault"), admin.publicKey.toBuffer()],
    program.programId
  );

  // 3. Call initialize_vault
  const edufiMintKp = Keypair.generate();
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

  console.log("Vault initialized");

  // 4. Each investor calls invest() with their amount and tranche
  for (const inv of investors as any[]) {
    const kp: Keypair = inv.kp;

    const investorUsdcAta = getAssociatedTokenAddressSync(usdcMint, kp.publicKey);
    const vaultUsdcAta = getAssociatedTokenAddressSync(usdcMint, treasuryVaultPda, true);
    const investorEdufiAta = getAssociatedTokenAddressSync(edufiMintKp.publicKey, kp.publicKey);

    await program.methods
      .invest(new anchor.BN(inv.amount.toString()), inv.tranche)
      .accounts({
        investor: kp.publicKey,
        treasuryVault: treasuryVaultPda,
        usdcMint,
        edufiMint: edufiMintKp.publicKey,
        investorUsdcAta,
        vaultUsdcAta,
        investorEdufiAta,
        tokenProgram: TOKEN_PROGRAM_ID,
      } as any)
      .signers([kp])
      .rpc();

    console.log(`${inv.name} invested ${Number(inv.amount) / USDC_UNIT} USDC`);
  }

  // 5. Each investor calls stake_tokens() with their full EDUFI balance
  for (const inv of investors as any[]) {
    const kp: Keypair = inv.kp;
    const investorEdufiAta = getAssociatedTokenAddressSync(edufiMintKp.publicKey, kp.publicKey);
    const stakingPoolEdufiAta = getAssociatedTokenAddressSync(edufiMintKp.publicKey, treasuryVaultPda, true);

    // In a full implementation you'd fetch the EDUFI balance; here we reuse the invested amount
    await program.methods
      .stakeTokens(new anchor.BN(inv.amount.toString()), inv.tranche)
      .accounts({
        investor: kp.publicKey,
        treasuryVault: treasuryVaultPda,
        edufiMint: edufiMintKp.publicKey,
        investorEdufiAta,
        stakingPoolEdufiAta,
        stakeRecord: PublicKey.findProgramAddressSync(
          [Buffer.from("stake"), kp.publicKey.toBuffer()],
          program.programId
        )[0],
        tokenProgram: TOKEN_PROGRAM_ID,
      } as any)
      .signers([kp])
      .rpc();

    console.log(`${inv.name} staked EDUFI`);
  }

  // 6. Revenue manager calls disburse_to_originator(14000 USDC)
  const vaultUsdcAta = getAssociatedTokenAddressSync(usdcMint, treasuryVaultPda, true);
  const originatorUsdcAta = getAssociatedTokenAddressSync(usdcMint, originator.publicKey);

  await program.methods
    .disburseToOriginator(new anchor.BN(totalDisbursement.toString()))
    .accounts({
      revenueManager: revenueManager.publicKey,
      treasuryVault: treasuryVaultPda,
      usdcMint,
      vaultUsdcAta,
      originator: originator.publicKey,
      originatorUsdcAta,
      disbursementRecord: PublicKey.findProgramAddressSync(
        [Buffer.from("disbursement"), originator.publicKey.toBuffer()],
        program.programId
      )[0],
      tokenProgram: TOKEN_PROGRAM_ID,
    } as any)
    .signers([revenueManager])
    .rpc();

  console.log("Disbursed 14000 USDC to originator (simulated off-chain loans)");
  console.log("30-day student loan disbursed (simulated)...");

  // 8. Revenue manager calls record_repayment(14000 principal, 140 interest)
  const principal = totalDisbursement;
  // interest already defined above

  await program.methods
    .recordRepayment(new anchor.BN(principal.toString()), new anchor.BN(interest.toString()))
    .accounts({
      revenueManager: revenueManager.publicKey,
      treasuryVault: treasuryVaultPda,
      usdcMint,
      vaultUsdcAta,
      revenueManagerUsdcAta,
      disbursementRecord: PublicKey.findProgramAddressSync(
        [Buffer.from("disbursement"), originator.publicKey.toBuffer()],
        program.programId
      )[0],
      repaymentRecord: PublicKey.findProgramAddressSync(
        [Buffer.from("repayment"), treasuryVaultPda.toBuffer()],
        program.programId
      )[0],
      tokenProgram: TOKEN_PROGRAM_ID,
    } as any)
    .signers([revenueManager])
    .rpc();

  console.log("Repayment recorded (principal + interest)");

  // 9. Revenue manager calls distribute_yield()
  await program.methods
    .distributeYield()
    .accounts({
      revenueManager: revenueManager.publicKey,
      treasuryVault: treasuryVaultPda,
      repaymentRecord: PublicKey.findProgramAddressSync(
        [Buffer.from("repayment"), treasuryVaultPda.toBuffer()],
        program.programId
      )[0],
    })
    .signers([revenueManager])
    .rpc();

  console.log("Yield distributed");

  // 10. Each investor calls redeem() for their full stake
  for (const inv of investors as any[]) {
    const kp: Keypair = inv.kp;
    const investorUsdcAta = getAssociatedTokenAddressSync(usdcMint, kp.publicKey);
    const stakingPoolEdufiAta = getAssociatedTokenAddressSync(edufiMintKp.publicKey, treasuryVaultPda, true);

    await program.methods
      .redeem(new anchor.BN(inv.amount.toString()))
      .accounts({
        investor: kp.publicKey,
        treasuryVault: treasuryVaultPda,
        usdcMint,
        edufiMint: edufiMintKp.publicKey,
        investorUsdcAta,
        vaultUsdcAta,
        stakingPoolEdufiAta,
        stakeRecord: PublicKey.findProgramAddressSync(
          [Buffer.from("stake"), kp.publicKey.toBuffer()],
          program.programId
        )[0],
        tokenProgram: TOKEN_PROGRAM_ID,
      } as any)
      .signers([kp])
      .rpc();
  }

  // 11. Log final USDC balances for all investors
  for (const inv of investors as any[]) {
    const kp: Keypair = inv.kp;
    const investorUsdcAta = getAssociatedTokenAddressSync(usdcMint, kp.publicKey);
    const bal = await connection.getTokenAccountBalance(investorUsdcAta);
    console.log(`${inv.name} final USDC balance: ${bal.value.uiAmountString}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

