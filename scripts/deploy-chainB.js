// File: scripts/deploy-chainB.js
import hre from 'hardhat';
import fs from 'fs';
import path from 'path';

async function main() {
  console.log('Deploying contracts to Chain B (chainId: 2222)...');

  const [deployer] = await hre.ethers.getSigners();
  console.log('Deploying with account:', deployer.address);

  // Deploy WrappedVaultToken
  const WrappedVaultToken = await hre.ethers.getContractFactory(
    'WrappedVaultToken',
  );
  const wrappedToken = await WrappedVaultToken.deploy();
  await wrappedToken.waitForDeployment();
  const wrappedTokenAddr = await wrappedToken.getAddress();
  console.log('WrappedVaultToken deployed to:', wrappedTokenAddr);

  // Deploy BridgeMint
  const BridgeMint = await hre.ethers.getContractFactory('BridgeMint');
  const bridgeMint = await BridgeMint.deploy(wrappedTokenAddr);
  await bridgeMint.waitForDeployment();
  const bridgeMintAddr = await bridgeMint.getAddress();
  console.log('BridgeMint deployed to:', bridgeMintAddr);

  // Transfer WrappedVaultToken ownership to BridgeMint
  await wrappedToken.transferOwnership(bridgeMintAddr);
  console.log('Transferred WrappedVaultToken ownership to BridgeMint');

  // Deploy GovernanceVoting
  const GovernanceVoting = await hre.ethers.getContractFactory(
    'GovernanceVoting',
  );
  const governanceVoting = await GovernanceVoting.deploy();
  await governanceVoting.waitForDeployment();
  const governanceVotingAddr = await governanceVoting.getAddress();
  console.log('GovernanceVoting deployed to:', governanceVotingAddr);

  // Save deployment addresses
  const deployment = {
    chainId: 2222,
    wrappedToken: wrappedTokenAddr,
    bridgeMint: bridgeMintAddr,
    governanceVoting: governanceVotingAddr,
    deployer: deployer.address,
    timestamp: new Date().toISOString(),
  };

  const deploymentPath = path.join('deployments', 'chainB.json');
  if (!fs.existsSync('deployments')) {
    fs.mkdirSync('deployments', { recursive: true });
  }
  fs.writeFileSync(deploymentPath, JSON.stringify(deployment, null, 2));
  console.log('Deployment saved to:', deploymentPath);

  console.log('\nChain B Deployment Summary:');
  console.log('==========================');
  console.log('WrappedVaultToken:', wrappedTokenAddr);
  console.log('BridgeMint:', bridgeMintAddr);
  console.log('GovernanceVoting:', governanceVotingAddr);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
