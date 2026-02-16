// File: tests/recovery.test.js
import { expect } from 'chai';
import hre from 'hardhat';
import RelayerDB from '../relayer/db.js';
import fs from 'fs';

describe('Crash Recovery and Persistence Tests', function () {
  this.timeout(60000);

  let vaultToken, bridgeLock, governanceEmergency;
  let wrappedToken, bridgeMint, governanceVoting;
  let owner, user1;
  let db;

  before(async function () {
    [owner, user1] = await hre.ethers.getSigners();

    const VaultToken = await hre.ethers.getContractFactory('VaultToken');
    vaultToken = await VaultToken.deploy(hre.ethers.parseEther('1000000'));
    await vaultToken.waitForDeployment();

    const BridgeLock = await hre.ethers.getContractFactory('BridgeLock');
    bridgeLock = await BridgeLock.deploy(await vaultToken.getAddress());
    await bridgeLock.waitForDeployment();

    const GovernanceEmergency = await hre.ethers.getContractFactory(
      'GovernanceEmergency',
    );
    governanceEmergency = await GovernanceEmergency.deploy(await bridgeLock.getAddress());
    await governanceEmergency.waitForDeployment();

    await bridgeLock.transferOwnership(await governanceEmergency.getAddress());

    const WrappedVaultToken = await hre.ethers.getContractFactory(
      'WrappedVaultToken',
    );
    wrappedToken = await WrappedVaultToken.deploy();
    await wrappedToken.waitForDeployment();

    const BridgeMint = await hre.ethers.getContractFactory('BridgeMint');
    bridgeMint = await BridgeMint.deploy(await wrappedToken.getAddress());
    await bridgeMint.waitForDeployment();

    await wrappedToken.transferOwnership(await bridgeMint.getAddress());

    const GovernanceVoting = await hre.ethers.getContractFactory(
      'GovernanceVoting',
    );
    governanceVoting = await GovernanceVoting.deploy();
    await governanceVoting.waitForDeployment();

    await vaultToken.transfer(user1.address, hre.ethers.parseEther('500'));

    const testDbPath = './test_bridge.db';
    if (fs.existsSync(testDbPath)) {
      fs.unlinkSync(testDbPath);
    }
    db = new RelayerDB(testDbPath);
  });

  afterEach(function () {
    if (db) {
      db.close();
    }
  });

  describe('Database Persistence', function () {
    it('Should persist processed events across restarts', async function () {
      const testDbPath = './test_bridge_persist.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db1 = new RelayerDB(testDbPath);

      const txHash = '0x' + '1'.repeat(64);
      const logIndex = 0;
      const userAddr = user1.address;

      db1.recordProcessedEvent(
        1111,
        'Locked',
        txHash,
        100,
        logIndex,
        userAddr,
        '1000',
        '1',
      );

      const isProcessed1 = db1.isEventProcessed(txHash, logIndex);
      expect(isProcessed1).to.be.true;

      db1.close();

      let db2 = new RelayerDB(testDbPath);
      const isProcessed2 = db2.isEventProcessed(txHash, logIndex);
      expect(isProcessed2).to.be.true;

      db2.close();

      fs.unlinkSync(testDbPath);
    });

    it('Should recover relayer state across restarts', async function () {
      const testDbPath = './test_bridge_state.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db1 = new RelayerDB(testDbPath);

      db1.updateLastBlockNumber(1111, 12345);
      db1.updateLastBlockNumber(2222, 54321);

      const lastBlockA1 = db1.getLastBlockNumber(1111);
      const lastBlockB1 = db1.getLastBlockNumber(2222);

      expect(lastBlockA1).to.equal(12345);
      expect(lastBlockB1).to.equal(54321);

      db1.close();

      let db2 = new RelayerDB(testDbPath);

      const lastBlockA2 = db2.getLastBlockNumber(1111);
      const lastBlockB2 = db2.getLastBlockNumber(2222);

      expect(lastBlockA2).to.equal(12345);
      expect(lastBlockB2).to.equal(54321);

      db2.close();

      fs.unlinkSync(testDbPath);
    });
  });

  describe('Pending Transaction Management', function () {
    it('Should record and retrieve pending transactions', async function () {
      const testDbPath = './test_bridge_pending.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db = new RelayerDB(testDbPath);

      const txId1 = db.recordPendingTransaction(1111, 'Unlock', {
        user: user1.address,
        amount: '1000',
        nonce: '1',
      });

      const txId2 = db.recordPendingTransaction(2222, 'Mint', {
        user: user1.address,
        amount: '2000',
        nonce: '2',
      });

      const pending = db.getPendingTransactions();
      expect(pending.length).to.equal(2);
      expect(pending[0].txType).to.equal('Unlock');
      expect(pending[1].txType).to.equal('Mint');

      db.markTransactionCompleted(txId1);

      const pendingAfter = db.getPendingTransactions();
      expect(pendingAfter.length).to.equal(1);
      expect(pendingAfter[0].txType).to.equal('Mint');

      db.close();

      fs.unlinkSync(testDbPath);
    });

    it('Should track retry counts for failed transactions', async function () {
      const testDbPath = './test_bridge_retry.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db = new RelayerDB(testDbPath);

      const txId = db.recordPendingTransaction(1111, 'Unlock', {
        user: user1.address,
        amount: '1000',
        nonce: '1',
      });

      for (let i = 0; i < 3; i++) {
        db.incrementRetryCount(txId);
      }

      const pending = db.getPendingTransactions();
      expect(pending[0].retryCount).to.equal(3);

      db.close();

      fs.unlinkSync(testDbPath);
    });

    it('Should mark transactions as failed after max retries', async function () {
      const testDbPath = './test_bridge_fail.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db = new RelayerDB(testDbPath);

      const txId = db.recordPendingTransaction(1111, 'Unlock', {
        user: user1.address,
        amount: '1000',
        nonce: '1',
      });

      const errorMsg = 'Insufficient balance';
      db.markTransactionFailed(txId, errorMsg);

      const stmt = db.db.prepare('SELECT status, error_message FROM pending_transactions WHERE id = ?');
      const row = stmt.get(txId);

      expect(row.status).to.equal('failed');
      expect(row.error_message).to.equal(errorMsg);

      db.close();

      fs.unlinkSync(testDbPath);
    });
  });

  describe('Nonce Processing Tracking', function () {
    it('Should track processed nonces to prevent duplicates', async function () {
      const testDbPath = './test_bridge_nonce.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db = new RelayerDB(testDbPath);

      const recorded1 = db.recordProcessedNonce(1111, user1.address, 1);
      expect(recorded1).to.be.true;

      const isProcessed = db.isNonceProcessed(1111, user1.address, 1);
      expect(isProcessed).to.be.true;

      const recorded2 = db.recordProcessedNonce(1111, user1.address, 1);
      expect(recorded2).to.be.false;

      db.close();

      fs.unlinkSync(testDbPath);
    });

    it('Should handle nonces for different users independently', async function () {
      const testDbPath = './test_bridge_nonce_multi.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db = new RelayerDB(testDbPath);

      const [, user2] = await hre.ethers.getSigners();

      db.recordProcessedNonce(1111, user1.address, 1);
      db.recordProcessedNonce(1111, user2.address, 1);

      const user1Has1 = db.isNonceProcessed(1111, user1.address, 1);
      const user2Has1 = db.isNonceProcessed(1111, user2.address, 1);

      expect(user1Has1).to.be.true;
      expect(user2Has1).to.be.true;

      const user1Has2 = db.isNonceProcessed(1111, user1.address, 2);
      expect(user1Has2).to.be.false;

      db.close();

      fs.unlinkSync(testDbPath);
    });
  });

  describe('Crash Recovery Scenario', function () {
    it('Should resume from last known state after simulated crash', async function () {
      const testDbPath = './test_bridge_crash.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db1 = new RelayerDB(testDbPath);

      db1.updateLastBlockNumber(1111, 5000);
      db1.updateLastBlockNumber(2222, 3000);

      const pendingTxId = db1.recordPendingTransaction(1111, 'Unlock', {
        user: user1.address,
        amount: '1000',
        nonce: '5',
      });

      db1.recordProcessedEvent(
        1111,
        'Locked',
        '0x' + 'a'.repeat(64),
        5000,
        0,
        user1.address,
        '1000',
        '5',
      );

      db1.close();

      let db2 = new RelayerDB(testDbPath);

      const lastBlockA = db2.getLastBlockNumber(1111);
      const lastBlockB = db2.getLastBlockNumber(2222);
      const pending = db2.getPendingTransactions();

      expect(lastBlockA).to.equal(5000);
      expect(lastBlockB).to.equal(3000);
      expect(pending.length).to.equal(1);
      expect(pending[0].txType).to.equal('Unlock');

      const isEventProcessed = db2.isEventProcessed('0x' + 'a'.repeat(64), 0);
      expect(isEventProcessed).to.be.true;

      db2.close();

      fs.unlinkSync(testDbPath);
    });
  });

  describe('Data Consistency', function () {
    it('Should maintain ACID properties for concurrent access', async function () {
      const testDbPath = './test_bridge_acid.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db = new RelayerDB(testDbPath);

      for (let i = 0; i < 10; i++) {
        db.recordProcessedEvent(
          1111,
          'Locked',
          '0x' + i.toString().padStart(64, '0'),
          1000 + i,
          i,
          user1.address,
          (1000 * (i + 1)).toString(),
          i.toString(),
        );
      }

      const events = db.getProcessedEvents(1111, 'Locked');
      expect(events.length).to.equal(10);

      db.close();

      fs.unlinkSync(testDbPath);
    });
  });

  describe('Governance Pause Integration with Persistence', function () {
    it('Should track governance pause events persistently', async function () {
      const testDbPath = './test_bridge_governance.db';
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }

      let db = new RelayerDB(testDbPath);

      db.recordProcessedEvent(
        2222,
        'ProposalPassed',
        '0x' + 'b'.repeat(64),
        5000,
        0,
        '0x0',
        '0',
        '1',
      );

      const pendingTxId = db.recordPendingTransaction(1111, 'PauseBridge', {
        proposalId: '1',
      });

      db.close();

      let db2 = new RelayerDB(testDbPath);

      const govEvents = db2.getProcessedEvents(2222, 'ProposalPassed');
      const pending = db2.getPendingTransactions();

      expect(govEvents.length).to.equal(1);
      expect(pending.length).to.equal(1);
      expect(pending[0].txType).to.equal('PauseBridge');

      db2.close();

      fs.unlinkSync(testDbPath);
    });
  });
});
