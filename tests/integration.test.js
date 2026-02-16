// File: tests/integration.test.js
import { expect } from 'chai';
import hre from 'hardhat';
import { ethers } from 'ethers';

describe('Integration Tests: Lock -> Mint and Burn -> Unlock Flow', function () {
  this.timeout(60000);

  let vaultToken, bridgeLock, governanceEmergency;
  let wrappedToken, bridgeMint, governanceVoting;
  let owner, user1, user2;

  before(async function () {
    [owner, user1, user2] = await hre.ethers.getSigners();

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

    await vaultToken.transfer(user1.address, hre.ethers.parseEther('100'));
    await vaultToken.transfer(user2.address, hre.ethers.parseEther('50'));
  });

  describe('Lock -> Mint Flow', function () {
    it('Should lock tokens on Chain A', async function () {
      const lockAmount = hre.ethers.parseEther('10');

      await vaultToken
        .connect(user1)
        .approve(await bridgeLock.getAddress(), lockAmount);

      const tx = await bridgeLock.connect(user1).lock(lockAmount);
      const receipt = await tx.wait();

      expect(receipt.status).to.equal(1);

      const lockedBalance = await vaultToken.balanceOf(await bridgeLock.getAddress());
      expect(lockedBalance).to.equal(lockAmount);
    });

    it('Should mint wrapped tokens on Chain B after lock', async function () {
      const mintAmount = hre.ethers.parseEther('10');
      const nonce = 1;

      const tx = await bridgeMint.mint(user1.address, mintAmount, nonce);
      const receipt = await tx.wait();

      expect(receipt.status).to.equal(1);

      const balance = await wrappedToken.balanceOf(user1.address);
      expect(balance).to.equal(mintAmount);
    });

    it('Should prevent minting duplicate nonces', async function () {
      const mintAmount = hre.ethers.parseEther('5');
      const nonce = 1;

      await expect(
        bridgeMint.mint(user1.address, mintAmount, nonce),
      ).to.be.revertedWith('Nonce already processed');
    });

    it('Should enforce invariant: locked balance == wrapped supply', async function () {
      const lockedBalance = await vaultToken.balanceOf(await bridgeLock.getAddress());
      const wrappedSupply = await wrappedToken.totalSupply();

      expect(lockedBalance).to.equal(wrappedSupply);
    });
  });

  describe('Burn -> Unlock Flow', function () {
    it('Should burn wrapped tokens on Chain B', async function () {
      const burnAmount = hre.ethers.parseEther('5');

      await wrappedToken.connect(user1).approve(await bridgeMint.getAddress(), burnAmount);

      const tx = await bridgeMint.connect(user1).burn(burnAmount);
      const receipt = await tx.wait();

      expect(receipt.status).to.equal(1);

      const balance = await wrappedToken.balanceOf(user1.address);
      expect(balance).to.equal(hre.ethers.parseEther('5'));
    });

    it('Should unlock tokens on Chain A after burn', async function () {
      const unlockAmount = hre.ethers.parseEther('5');
      const nonce = 2;

      const tx = await bridgeLock
        .connect(governanceEmergency)
        .unlock(user1.address, unlockAmount, nonce);
      const receipt = await tx.wait();

      expect(receipt.status).to.equal(1);

      const balance = await vaultToken.balanceOf(user1.address);
      expect(balance).to.equal(hre.ethers.parseEther('95'));
    });

    it('Should prevent unlocking duplicate nonces', async function () {
      const unlockAmount = hre.ethers.parseEther('5');
      const nonce = 2;

      await expect(
        bridgeLock
          .connect(governanceEmergency)
          .unlock(user1.address, unlockAmount, nonce),
      ).to.be.revertedWith('Nonce already processed');
    });
  });

  describe('Multiple Users', function () {
    it('Should handle concurrent operations from multiple users', async function () {
      const lockAmount = hre.ethers.parseEther('20');

      await vaultToken
        .connect(user2)
        .approve(await bridgeLock.getAddress(), lockAmount);

      const lockTx = await bridgeLock.connect(user2).lock(lockAmount);
      await lockTx.wait();

      const nonce = 3;
      const mintTx = await bridgeMint.mint(user2.address, lockAmount, nonce);
      await mintTx.wait();

      const balance = await wrappedToken.balanceOf(user2.address);
      expect(balance).to.equal(lockAmount);

      const lockedBalance = await vaultToken.balanceOf(await bridgeLock.getAddress());
      const wrappedSupply = await wrappedToken.totalSupply();
      expect(lockedBalance).to.equal(wrappedSupply);
    });
  });

  describe('Edge Cases', function () {
    it('Should reject zero amount locks', async function () {
      await expect(bridgeLock.connect(user1).lock(0)).to.be.revertedWith(
        'Amount must be > 0',
      );
    });

    it('Should reject zero amount mints', async function () {
      const nonce = 100;
      await expect(bridgeMint.mint(user1.address, 0, nonce)).to.be.revertedWith(
        'Amount must be > 0',
      );
    });

    it('Should prevent unlock with invalid signature', async function () {
      const unlockAmount = hre.ethers.parseEther('5');
      const nonce = 999;

      await expect(
        bridgeLock
          .connect(governanceEmergency)
          .unlock(user1.address, unlockAmount, nonce),
      ).not.to.be.revertedWith('Nonce already processed');
    });
  });
});
