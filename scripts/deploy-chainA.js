// File: scripts/deploy-chainA.js
import hre from 'hardhat';
import fs from 'fs';
import path from 'path';

async function main() {
  console.log('Deploying contracts to Chain A (chainId: 1111)...');

  const [deployer] = await hre.ethers.getSigners();
  console.log('Deploying with account:', deployer.address);

  // Deploy VaultToken
  const VaultToken = await hre.ethers.getContractFactory('VaultToken');
  const vaultToken = await VaultToken.deploy(hre.ethers.parseEther('1000000'));
  await vaultToken.waitForDeployment();
  const vaultTokenAddr = await vaultToken.getAddress();
  console.log('VaultToken deployed to:', vaultTokenAddr);

  // Deploy BridgeLock
  const BridgeLock = await hre.ethers.getContractFactory('BridgeLock');
  const bridgeLock = await BridgeLock.deploy(vaultTokenAddr);
  await bridgeLock.waitForDeployment();
  const bridgeLockAddr = await bridgeLock.getAddress();
  console.log('BridgeLock deployed to:', bridgeLockAddr);

  // Deploy GovernanceEmergency
  const GovernanceEmergency = await hre.ethers.getContractFactory(
    'GovernanceEmergency',
  );
  const governanceEmergency = await GovernanceEmergency.deploy(bridgeLockAddr);
  await governanceEmergency.waitForDeployment();
  const governanceEmergencyAddr = await governanceEmergency.getAddress();
  console.log('GovernanceEmergency deployed to:', governanceEmergencyAddr);

  // Transfer BridgeLock ownership to GovernanceEmergency
  await bridgeLock.transferOwnership(governanceEmergencyAddr);
  console.log('Transferred BridgeLock ownership to GovernanceEmergency');

  // Save deployment addresses
  const deployment = {
    chainId: 1111,
    vaultToken: vaultTokenAddr,
    bridgeLock: bridgeLockAddr,
    governanceEmergency: governanceEmergencyAddr,
    deployer: deployer.address,
    timestamp: new Date().toISOString(),
  };

  const deploymentPath = path.join('deployments', 'chainA.json');
  if (!fs.existsSync('deployments')) {
    fs.mkdirSync('deployments', { recursive: true });
  }
  fs.writeFileSync(deploymentPath, JSON.stringify(deployment, null, 2));
  console.log('Deployment saved to:', deploymentPath);

  console.log('\nChain A Deployment Summary:');
  console.log('==========================');
  console.log('VaultToken:', vaultTokenAddr);
  console.log('BridgeLock:', bridgeLockAddr);
  console.log('GovernanceEmergency:', governanceEmergencyAddr);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
