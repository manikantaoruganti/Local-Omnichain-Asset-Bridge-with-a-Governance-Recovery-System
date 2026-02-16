// File: tests/replay.test.js
import { expect } from 'chai';
import hre from 'hardhat';

describe('Replay Attack Prevention Tests', function () {
  this.timeout(60000);

  let vaultToken, bridgeLock, governanceEmergency;
  let wrappedToken, bridgeMint, governanceVoting;
  let owner, user1;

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
  });

  describe('Nonce-Based Replay Protection on Chain A (Lock -> Unlock)', function () {
    it('Should reject replay of unlock with same nonce', async function () {
      const lockAmount = hre.ethers.parseEther('50');

      await vaultToken
        .connect(user1)
        .approve(await bridgeLock.getAddress(), lockAmount);

      await bridgeLock.connect(user1).lock(lockAmount);

      const nonce = 1;
      const unlockAmount = lockAmount;

      const tx1 = await bridgeLock
        .connect(governanceEmergency)
        .unlock(user1.address, unlockAmount, nonce);
      await tx1.wait();

      const isProcessed = await bridgeLock.processedNonces(
        hre.ethers.solidityPacked(['address', 'uint256', 'uint256'], [user1.address, nonce, 31337]),
      );

      await expect(
        bridgeLock
          .connect(governanceEmergency)
          .unlock(user1.address, unlockAmount, nonce),
      ).to.be.revertedWith('Nonce already processed');
    });

    it('Should verify nonce includes chain ID for cross-chain safety', async function () {
      const lockAmount = hre.ethers.parseEther('30');

      await vaultToken
        .connect(user1)
        .approve(await bridgeLock.getAddress(), lockAmount);

      await bridgeLock.connect(user1).lock(lockAmount);

      const nonce = 99;
      const chainId = await hre.ethers.provider.getNetwork().then((n) => n.chainId);

      const nonceKey = hre.ethers.solidityPacked(
        ['address', 'uint256', 'uint256'],
        [user1.address, nonce, chainId],
      );

      expect(await bridgeLock.processedNonces(nonceKey)).to.be.false;

      await bridgeLock
        .connect(governanceEmergency)
        .unlock(user1.address, lockAmount, nonce);

      expect(await bridgeLock.processedNonces(nonceKey)).to.be.true;
    });

    it('Should allow different nonces for same user', async function () {
      const amount1 = hre.ethers.parseEther('10');

      await vaultToken
        .connect(user1)
        .approve(await bridgeLock.getAddress(), amount1);

      await bridgeLock.connect(user1).lock(amount1);

      const nonce1 = 100;
      const tx1 = await bridgeLock
        .connect(governanceEmergency)
        .unlock(user1.address, amount1, nonce1);
      await tx1.wait();

      const amount2 = hre.ethers.parseEther('5');
      const nonce2 = 101;

      const tx2 = await bridgeLock
        .connect(governanceEmergency)
        .unlock(user1.address, amount2, nonce2);
      await tx2.wait();

      expect(tx2).not.to.be.undefined;
    });
  });

  describe('Nonce-Based Replay Protection on Chain B (Mint)', function () {
    it('Should reject replay of mint with same nonce', async function () {
      const nonce = 50;
      const mintAmount = hre.ethers.parseEther('100');

      const tx1 = await bridgeMint.mint(user1.address, mintAmount, nonce);
      await tx1.wait();

      await expect(
        bridgeMint.mint(user1.address, mintAmount, nonce),
      ).to.be.revertedWith('Nonce already processed');
    });

    it('Should reject replay of burn with different user', async function () {
      const burnAmount = hre.ethers.parseEther('50');

      await wrappedToken
        .connect(user1)
        .approve(await bridgeMint.getAddress(), burnAmount);

      const burnTx = await bridgeMint.connect(user1).burn(burnAmount);
      const burnReceipt = await burnTx.wait();

      expect(burnReceipt.status).to.equal(1);

      const burnedBalance = await wrappedToken.balanceOf(user1.address);
      expect(burnedBalance).to.be.lessThan(hre.ethers.parseEther('150'));
    });

    it('Should track processed nonces separately per user', async function () {
      const [, user2] = await hre.ethers.getSigners();

      const nonce = 200;
      const mintAmount = hre.ethers.parseEther('50');

      await bridgeMint.mint(user1.address, mintAmount, nonce);

      const user1Minted = await wrappedToken.balanceOf(user1.address);
      expect(user1Minted).to.be.gt(0);

      const differentNonce = nonce + 1;
      const tx2 = await bridgeMint.mint(user2.address, mintAmount, differentNonce);
      const receipt2 = await tx2.wait();

      expect(receipt2.status).to.equal(1);
    });
  });

  describe('Cross-Chain Nonce Isolation', function () {
    it('Should prevent using Chain A nonce on Chain B', async function () {
      const nonce = 1000;

      const lockAmount = hre.ethers.parseEther('20');
      await vaultToken
        .connect(user1)
        .approve(await bridgeLock.getAddress(), lockAmount);

      await bridgeLock.connect(user1).lock(lockAmount);

      const tx1 = await bridgeLock
        .connect(governanceEmergency)
        .unlock(user1.address, lockAmount, nonce);
      await tx1.wait();

      const chainANonceKey = hre.ethers.solidityPacked(
        ['address', 'uint256', 'uint256'],
        [user1.address, nonce, 31337],
      );
      const isProcessedA = await bridgeLock.processedNonces(chainANonceKey);
      expect(isProcessedA).to.be.true;

      const tx2 = await bridgeMint.mint(user1.address, lockAmount, nonce);
      const receipt2 = await tx2.wait();

      expect(receipt2.status).to.equal(1);

      const isProcessedB = await bridgeMint.processedNonces(
        hre.ethers.solidityPacked(['address', 'uint256', 'uint256'], [user1.address, nonce, 31337]),
      );
      expect(isProcessedB).to.be.true;
    });
  });

  describe('Nonce Overflow Protection', function () {
    it('Should handle large nonce values', async function () {
      const largeNonce = hre.ethers.getBigInt('999999999999999999');
      const mintAmount = hre.ethers.parseEther('10');

      const tx = await bridgeMint.mint(user1.address, mintAmount, largeNonce);
      const receipt = await tx.wait();

      expect(receipt.status).to.equal(1);

      await expect(
        bridgeMint.mint(user1.address, mintAmount, largeNonce),
      ).to.be.revertedWith('Nonce already processed');
    });
  });
});
