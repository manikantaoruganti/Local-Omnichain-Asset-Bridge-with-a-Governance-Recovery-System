// File: relayer/listener.js
import { ethers } from 'ethers';
import RelayerDB from './db.js';

const BRIDGE_LOCK_ABI = [
  'event Locked(address indexed user, uint256 amount, uint256 nonce, uint256 timestamp)',
  'event Unlocked(address indexed user, uint256 amount, uint256 nonce, uint256 timestamp)',
  'function unlock(address user, uint256 amount, uint256 nonce) external',
];

const BRIDGE_MINT_ABI = [
  'event Minted(address indexed user, uint256 amount, uint256 nonce, uint256 timestamp)',
  'event Burned(address indexed user, uint256 amount, uint256 nonce, uint256 timestamp)',
  'function mint(address user, uint256 amount, uint256 nonce) external',
];

const GOVERNANCE_VOTING_ABI = [
  'event ProposalPassed(uint256 indexed proposalId, uint8 proposalType, uint256 timestamp)',
];

const GOVERNANCE_EMERGENCY_ABI = ['function pauseBridge() external'];

class RelayerListener {
  constructor(
    chainAProvider,
    chainBProvider,
    bridgeLockAddr,
    bridgeMintAddr,
    governanceVotingAddr,
    governanceEmergencyAddr,
    signerPrivateKey,
    confirmationBlocks = 3,
  ) {
    this.chainAProvider = chainAProvider;
    this.chainBProvider = chainBProvider;

    this.bridgeLockAddr = bridgeLockAddr;
    this.bridgeMintAddr = bridgeMintAddr;
    this.governanceVotingAddr = governanceVotingAddr;
    this.governanceEmergencyAddr = governanceEmergencyAddr;

    this.signerPrivateKey = signerPrivateKey;
    this.confirmationBlocks = confirmationBlocks;

    this.db = new RelayerDB();

    this.chainASigner = new ethers.Wallet(signerPrivateKey, chainAProvider);
    this.chainBSigner = new ethers.Wallet(signerPrivateKey, chainBProvider);

    this.bridgeLock = new ethers.Contract(
      bridgeLockAddr,
      BRIDGE_LOCK_ABI,
      this.chainASigner,
    );
    this.bridgeMint = new ethers.Contract(
      bridgeMintAddr,
      BRIDGE_MINT_ABI,
      this.chainBSigner,
    );
    this.governanceVoting = new ethers.Contract(
      governanceVotingAddr,
      GOVERNANCE_VOTING_ABI,
      chainBProvider,
    );
    this.governanceEmergency = new ethers.Contract(
      governanceEmergencyAddr,
      GOVERNANCE_EMERGENCY_ABI,
      this.chainASigner,
    );
  }

  async start(pollInterval = 5000) {
    console.log('[Relayer] Starting listener...');
    this.running = true;
    this.pollInterval = pollInterval;

    await this.processAllPendingTransactions();

    this.listenerLoop();
  }

  async listenerLoop() {
    while (this.running) {
      try {
        await this.checkChainAEvents();
        await this.checkChainBEvents();
        await this.processAllPendingTransactions();
      } catch (error) {
        console.error('[Relayer] Error in listener loop:', error.message);
      }

      await new Promise((resolve) => setTimeout(resolve, this.pollInterval));
    }
  }

  async checkChainAEvents() {
    try {
      const currentBlock = await this.chainAProvider.getBlockNumber();
      const lastProcessedBlock = this.db.getLastBlockNumber(1111);
      const startBlock = Math.max(lastProcessedBlock, currentBlock - 1000);

      if (currentBlock - startBlock < this.confirmationBlocks) {
        return;
      }

      const safeBlock = currentBlock - this.confirmationBlocks;

      const lockedFilter = this.bridgeLock.filters.Locked();
      const lockedLogs = await this.chainAProvider.getLogs({
        address: this.bridgeLockAddr,
        topics: lockedFilter.topics,
        fromBlock: startBlock,
        toBlock: safeBlock,
      });

      for (const log of lockedLogs) {
        if (this.db.isEventProcessed(log.transactionHash, log.logIndex)) {
          continue;
        }

        const parsed = this.bridgeLock.interface.parseLog(log);
        const { user, amount, nonce } = parsed.args;

        console.log(`[Relayer] Locked event: user=${user}, amount=${amount}, nonce=${nonce}`);

        this.db.recordProcessedEvent(
          1111,
          'Locked',
          log.transactionHash,
          log.blockNumber,
          log.logIndex,
          user,
          amount.toString(),
          nonce.toString(),
        );

        this.db.recordPendingTransaction(2222, 'Mint', {
          user,
          amount: amount.toString(),
          nonce: nonce.toString(),
        });
      }

      this.db.updateLastBlockNumber(1111, safeBlock);
    } catch (error) {
      console.error('[Relayer] Error checking Chain A events:', error.message);
    }
  }

  async checkChainBEvents() {
    try {
      const currentBlock = await this.chainBProvider.getBlockNumber();
      const lastProcessedBlock = this.db.getLastBlockNumber(2222);
      const startBlock = Math.max(lastProcessedBlock, currentBlock - 1000);

      if (currentBlock - startBlock < this.confirmationBlocks) {
        return;
      }

      const safeBlock = currentBlock - this.confirmationBlocks;

      const burnedFilter = this.bridgeMint.filters.Burned();
      const burnedLogs = await this.chainBProvider.getLogs({
        address: this.bridgeMintAddr,
        topics: burnedFilter.topics,
        fromBlock: startBlock,
        toBlock: safeBlock,
      });

      for (const log of burnedLogs) {
        if (this.db.isEventProcessed(log.transactionHash, log.logIndex)) {
          continue;
        }

        const parsed = this.bridgeMint.interface.parseLog(log);
        const { user, amount, nonce } = parsed.args;

        console.log(`[Relayer] Burned event: user=${user}, amount=${amount}, nonce=${nonce}`);

        this.db.recordProcessedEvent(
          2222,
          'Burned',
          log.transactionHash,
          log.blockNumber,
          log.logIndex,
          user,
          amount.toString(),
          nonce.toString(),
        );

        this.db.recordPendingTransaction(1111, 'Unlock', {
          user,
          amount: amount.toString(),
          nonce: nonce.toString(),
        });
      }

      const proposalFilter = this.governanceVoting.filters.ProposalPassed();
      const proposalLogs = await this.chainBProvider.getLogs({
        address: this.governanceVotingAddr,
        topics: proposalFilter.topics,
        fromBlock: startBlock,
        toBlock: safeBlock,
      });

      for (const log of proposalLogs) {
        if (this.db.isEventProcessed(log.transactionHash, log.logIndex)) {
          continue;
        }

        const parsed = this.governanceVoting.interface.parseLog(log);
        const { proposalId, proposalType } = parsed.args;

        console.log(`[Relayer] ProposalPassed event: proposalId=${proposalId}, type=${proposalType}`);

        this.db.recordProcessedEvent(
          2222,
          'ProposalPassed',
          log.transactionHash,
          log.blockNumber,
          log.logIndex,
          '0x0',
          '0',
          proposalId.toString(),
        );

        if (proposalType === 0) {
          this.db.recordPendingTransaction(1111, 'PauseBridge', {
            proposalId: proposalId.toString(),
          });
        }
      }

      this.db.updateLastBlockNumber(2222, safeBlock);
    } catch (error) {
      console.error('[Relayer] Error checking Chain B events:', error.message);
    }
  }

  async processAllPendingTransactions() {
    const pendingTxs = this.db.getPendingTransactions(10);

    for (const pendingTx of pendingTxs) {
      try {
        await this.processPendingTransaction(pendingTx);
      } catch (error) {
        console.error(
          `[Relayer] Error processing tx ${pendingTx.id}:`,
          error.message,
        );
        this.db.incrementRetryCount(pendingTx.id);

        if (pendingTx.retryCount >= 5) {
          this.db.markTransactionFailed(pendingTx.id, error.message);
          console.error(
            `[Relayer] Transaction ${pendingTx.id} failed after 5 retries`,
          );
        }
      }
    }
  }

  async processPendingTransaction(pendingTx) {
    if (pendingTx.txType === 'Mint') {
      const { user, amount, nonce } = pendingTx.txData;

      if (this.db.isNonceProcessed(2222, user, nonce)) {
        this.db.markTransactionCompleted(pendingTx.id);
        return;
      }

      const tx = await this.bridgeMint.mint(user, amount, nonce, {
        gasLimit: 200000,
      });

      const receipt = await tx.wait(this.confirmationBlocks);
      console.log(`[Relayer] Mint executed: txHash=${receipt.hash}`);

      this.db.recordProcessedNonce(2222, user, parseInt(nonce));
      this.db.markTransactionCompleted(pendingTx.id);
    } else if (pendingTx.txType === 'Unlock') {
      const { user, amount, nonce } = pendingTx.txData;

      if (this.db.isNonceProcessed(1111, user, nonce)) {
        this.db.markTransactionCompleted(pendingTx.id);
        return;
      }

      const tx = await this.bridgeLock.unlock(user, amount, nonce, {
        gasLimit: 200000,
      });

      const receipt = await tx.wait(this.confirmationBlocks);
      console.log(`[Relayer] Unlock executed: txHash=${receipt.hash}`);

      this.db.recordProcessedNonce(1111, user, parseInt(nonce));
      this.db.markTransactionCompleted(pendingTx.id);
    } else if (pendingTx.txType === 'PauseBridge') {
      const tx = await this.governanceEmergency.pauseBridge({
        gasLimit: 200000,
      });

      const receipt = await tx.wait(this.confirmationBlocks);
      console.log(`[Relayer] PauseBridge executed: txHash=${receipt.hash}`);

      this.db.markTransactionCompleted(pendingTx.id);
    }
  }

  stop() {
    this.running = false;
    console.log('[Relayer] Stopping listener...');
    this.db.close();
  }
}

export default RelayerListener;
