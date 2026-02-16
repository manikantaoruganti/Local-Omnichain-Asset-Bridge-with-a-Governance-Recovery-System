# Omnichain Asset Bridge

A production-ready local omnichain asset bridge with cross-chain governance recovery, relayer service, and crash recovery persistence.

## Features

- **Two Independent Local Blockchains**: Chain A (Port 8545, ChainID 1111) and Chain B (Port 9545, ChainID 2222)
- **Secure Asset Locking & Minting**: Lock tokens on Chain A, mint wrapped tokens on Chain B
- **Burn & Unlock**: Burn wrapped tokens on Chain B, unlock originals on Chain A
- **Nonce-Based Replay Protection**: Strict nonce validation with chain ID encoding to prevent replay attacks
- **Node.js Relayer Service**: Listens to cross-chain events with 3-block confirmation requirement
- **SQLite Persistence**: Crash recovery with persistent state management
- **Cross-Chain Governance**: Vote on proposals to pause bridge in emergencies
- **Dockerized Environment**: Docker Compose with health checks and service dependencies
- **Idempotent Operations**: Duplicate prevention through nonce mapping

## Project Structure

```
.
├── contracts/
│   ├── chainA/
│   │   ├── VaultToken.sol          # Original ERC20 token
│   │   ├── BridgeLock.sol          # Locks tokens on Chain A
│   │   └── GovernanceEmergency.sol  # Emergency pause mechanism
│   └── chainB/
│       ├── WrappedVaultToken.sol    # Wrapped ERC20 on Chain B
│       ├── BridgeMint.sol           # Mints wrapped tokens on Chain B
│       └── GovernanceVoting.sol     # Cross-chain governance voting
├── scripts/
│   ├── deploy-chainA.js
│   └── deploy-chainB.js
├── relayer/
│   ├── index.js                     # Main relayer entry point
│   ├── listener.js                  # Event listener & transaction processor
│   ├── db.js                        # SQLite persistence layer
│   └── Dockerfile
├── tests/
│   ├── integration.test.js          # Lock->Mint, Burn->Unlock flows
│   ├── replay.test.js               # Nonce-based replay protection
│   └── recovery.test.js             # Crash recovery & persistence
├── docker-compose.yml
├── hardhat.config.js
├── package.json
├── .env.example
├── README.md
└── architecture.md
```

## Quick Start

### Prerequisites

- Node.js 18+
- Docker & Docker Compose
- npm or pnpm

### Installation

```bash
# Clone and install dependencies
npm install

# Copy environment variables
cp .env.example .env

# Compile contracts
npm run build
```

### Local Development (Without Docker)

```bash
# Terminal 1: Start hardhat test network
npx hardhat node

# Terminal 2: Deploy contracts
npm run deploy

# Terminal 3: Run relayer
npm run relayer
```

### With Docker Compose

```bash
# Start all services
npm run docker:up

# View logs
npm run docker:logs

# Stop services
npm run docker:down
```

## Smart Contracts

### Chain A (Lock Chain)

#### VaultToken.sol
- ERC20 token representing the original asset
- Minted by owner, can be transferred and burned

#### BridgeLock.sol
- Accepts ERC20 tokens via `lock(amount)` → emits `Locked` event with nonce
- Owner can call `unlock(user, amount, nonce)` → emits `Unlocked` event
- Nonce-based replay protection: `processedNonces[keccak256(user, nonce, chainId)]`
- Pausable via `pause()` and `unpause()`

#### GovernanceEmergency.sol
- Emergency pause mechanism for Bridge Lock
- Can be triggered by governance voting on Chain B
- Manages bridge pause state

### Chain B (Mint Chain)

#### WrappedVaultToken.sol
- Wrapped ERC20 token representing locked assets on Chain A
- Minted by Bridge Mint contract

#### BridgeMint.sol
- Owner can call `mint(user, amount, nonce)` → emits `Minted` event
- Users call `burn(amount)` → emits `Burned` event with nonce
- Nonce-based replay protection: `processedNonces[keccak256(user, nonce, chainId)]`
- Pausable via `pause()` and `unpause()`

#### GovernanceVoting.sol
- Governance voting contract for cross-chain governance
- `createProposal(proposalType, requiredVotes)` → creates new proposal
- `vote(proposalId)` → users vote on proposal
- Emits `ProposalPassed` when vote threshold reached
- Proposal types: 0 = PauseBridge, 1 = UnpauseBridge, 2 = UpdateThreshold

## Relayer Service

### Architecture

The relayer listens to events on both chains and maintains state in SQLite:

1. **Event Listener**: Continuously polls both chains for new events
2. **Confirmation Buffer**: Waits for 3 block confirmations before processing
3. **Transaction Queue**: Stores pending transactions in SQLite
4. **Processor**: Executes transactions and records processed nonces
5. **Recovery**: Resumes from last known state after crash/restart

### Event Processing Flow

#### Lock → Mint Flow
```
Chain A: User calls lock(amount) 
  ↓
Relayer detects Locked event
  ↓
Relayer records in SQLite
  ↓
Chain B: Relayer calls mint(user, amount, nonce)
  ↓
Wrapped tokens minted to user
```

#### Burn → Unlock Flow
```
Chain B: User calls burn(amount)
  ↓
Relayer detects Burned event
  ↓
Relayer records in SQLite
  ↓
Chain A: Relayer calls unlock(user, amount, nonce)
  ↓
Original tokens returned to user
```

#### Governance Pause Flow
```
Chain B: Governance votes on PauseBridge proposal
  ↓
ProposalPassed event emitted
  ↓
Relayer detects event
  ↓
Chain A: Relayer calls governanceEmergency.pauseBridge()
  ↓
Bridge enters paused state
```

### Crash Recovery

The relayer maintains persistent state in SQLite across crashes:

- **Last block numbers** for each chain (tracks sync progress)
- **Processed events** (prevents duplicate processing)
- **Pending transactions** (retries after restart)
- **Processed nonces** (prevents idempotency violations)

When relayer restarts:
1. Loads last known block numbers from SQLite
2. Resumes listening from safe block (current - confirmationBlocks)
3. Processes all pending transactions
4. Continues normal operation

### Configuration

Environment variables in `.env`:

```
CHAIN_A_RPC=http://127.0.0.1:8545
CHAIN_B_RPC=http://127.0.0.1:9545
PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb476c6b8d6c1f02e1d45cc7d5e81
CONFIRMATION_BLOCKS=3
RELAYER_POLL_INTERVAL=5000
RELAYER_DB_PATH=./relayer/bridge.db
```

## Replay Attack Prevention

### Nonce-Based Protection

Each bridge operation includes a unique nonce mapped to:
- User address
- Nonce value
- Source chain ID

```solidity
bytes32 nonceKey = keccak256(abi.encodePacked(user, nonce, block.chainid));
require(!processedNonces[nonceKey], "Nonce already processed");
processedNonces[nonceKey] = true;
```

### Key Features

1. **Chain ID Isolation**: Same nonce on different chains are tracked separately
2. **User-Specific**: Different users can use same nonce values
3. **Strict Idempotency**: Once processed, nonce cannot be reused
4. **Relayer Idempotency**: Database tracks processed nonces to prevent duplicate executions

## Testing

### Run All Tests
```bash
npm test
```

### Integration Tests
Tests lock→mint and burn→unlock flows, multi-user scenarios, edge cases:
```bash
npm run test:integration
```

### Replay Protection Tests
Tests nonce-based replay protection, cross-chain nonce isolation, nonce overflow:
```bash
npm run test:replay
```

### Recovery Tests
Tests crash recovery, persistence, pending transaction management, data consistency:
```bash
npm run test:recovery
```

## Invariants

The system maintains these invariants:

1. **Conservation**: `BridgeLock.tokenBalance == WrappedVaultToken.totalSupply`
2. **Nonce Uniqueness**: Each (user, nonce, chainId) tuple processed at most once
3. **Atomicity**: Bridge operations succeed or fail completely
4. **Idempotency**: Rerunning relayer doesn't double-mint or double-unlock

## Database Schema

### processed_events
Tracks all events processed by relayer:
- chain_id, event_type, transaction_hash, block_number
- log_index (unique with tx_hash), user_address, amount, nonce

### relayer_state
Tracks sync progress:
- last_block_chain_a, last_block_chain_b

### pending_transactions
Queue of transactions awaiting execution:
- chain_id, transaction_type, transaction_data
- status (pending/completed/failed), retry_count

### processed_nonces
Tracks all processed nonces to prevent idempotency violations:
- chain_id, user_address, nonce (unique composite key)

## Security Considerations

1. **Private Key Management**: Use proper key management in production (no hardcoded keys)
2. **Confirmation Blocks**: Configurable confirmation requirement (default 3)
3. **Rate Limiting**: Relayer has retry logic with exponential backoff
4. **Nonce Exhaustion**: Uses uint256 nonces, effectively unlimited
5. **Access Control**: All bridge operations protected by Ownable/governance checks

## Performance

- **Event Polling**: 5 second intervals (configurable)
- **Block Confirmations**: 3 blocks (configurable)
- **Pending TX Processing**: Batch processing of up to 10 transactions per cycle
- **Database**: SQLite with WAL mode for ACID compliance and concurrent access

## Production Deployment

For production deployment:

1. **Use secure key management** (hardware wallet, HSM, Vault)
2. **Increase confirmation blocks** (e.g., 12 blocks for mainnet)
3. **Monitor relayer health** (add metrics, alerting)
4. **Set up proper RPC endpoints** (redundancy, load balancing)
5. **Enable database backups** (daily snapshots)
6. **Use separate relayer accounts** (with rate limiting)
7. **Implement governance** (multisig or DAO)

## License

MIT
