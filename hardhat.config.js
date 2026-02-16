// File: hardhat.config.js
import '@nomicfoundation/hardhat-ethers';
import '@nomicfoundation/hardhat-chai-matchers';

export default {
  solidity: {
    version: '0.8.20',
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    chainA: {
      url: process.env.CHAIN_A_RPC || 'http://127.0.0.1:8545',
      chainId: 1111,
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    },
    chainB: {
      url: process.env.CHAIN_B_RPC || 'http://127.0.0.1:9545',
      chainId: 2222,
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    },
    hardhat: {
      chainId: 31337,
      forking: {
        enabled: false,
      },
    },
  },
  paths: {
    sources: './contracts',
    tests: './tests',
    artifacts: './artifacts',
    cache: './cache',
  },
  mocha: {
    timeout: 40000,
  },
};
