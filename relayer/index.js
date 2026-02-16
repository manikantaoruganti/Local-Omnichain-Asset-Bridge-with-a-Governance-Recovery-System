// File: relayer/index.js
import dotenv from 'dotenv';
import { ethers } from 'ethers';
import RelayerListener from './listener.js';
import fs from 'fs';
import path from 'path';

dotenv.config();

const CHAIN_A_RPC = process.env.CHAIN_A_RPC || 'http://127.0.0.1:8545';
const CHAIN_B_RPC = process.env.CHAIN_B_RPC || 'http://127.0.0.1:9545';
const PRIVATE_KEY =
  process.env.PRIVATE_KEY ||
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb476c6b8d6c1f02e1d45cc7d5e81';
const CONFIRMATION_BLOCKS = parseInt(process.env.CONFIRMATION_BLOCKS || '3');
const RELAYER_POLL_INTERVAL = parseInt(process.env.RELAYER_POLL_INTERVAL || '5000');

async function loadDeployments() {
  try {
    const chainAPath = path.join('deployments', 'chainA.json');
    const chainBPath = path.join('deployments', 'chainB.json');

    if (!fs.existsSync(chainAPath) || !fs.existsSync(chainBPath)) {
      throw new Error('Deployment files not found. Run: npm run deploy');
    }

    const chainADeployment = JSON.parse(fs.readFileSync(chainAPath, 'utf8'));
    const chainBDeployment = JSON.parse(fs.readFileSync(chainBPath, 'utf8'));

    return {
      bridgeLock: chainADeployment.bridgeLock,
      governanceEmergency: chainADeployment.governanceEmergency,
      bridgeMint: chainBDeployment.bridgeMint,
      governanceVoting: chainBDeployment.governanceVoting,
    };
  } catch (error) {
    console.error('Failed to load deployments:', error.message);
    process.exit(1);
  }
}

async function main() {
  console.log('Starting Omnichain Asset Bridge Relayer...');
  console.log('Chain A RPC:', CHAIN_A_RPC);
  console.log('Chain B RPC:', CHAIN_B_RPC);
  console.log('Confirmation Blocks:', CONFIRMATION_BLOCKS);
  console.log('Poll Interval (ms):', RELAYER_POLL_INTERVAL);

  const deployments = await loadDeployments();

  const chainAProvider = new ethers.JsonRpcProvider(CHAIN_A_RPC);
  const chainBProvider = new ethers.JsonRpcProvider(CHAIN_B_RPC);

  const relayerListener = new RelayerListener(
    chainAProvider,
    chainBProvider,
    deployments.bridgeLock,
    deployments.bridgeMint,
    deployments.governanceVoting,
    deployments.governanceEmergency,
    PRIVATE_KEY,
    CONFIRMATION_BLOCKS,
  );

  process.on('SIGINT', () => {
    console.log('\nShutting down relayer gracefully...');
    relayerListener.stop();
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    console.log('SIGTERM received. Shutting down...');
    relayerListener.stop();
    process.exit(0);
  });

  await relayerListener.start(RELAYER_POLL_INTERVAL);
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
