# Omnichain Asset Bridge - System Architecture

## Overview

This document describes the architecture of the Omnichain Asset Bridge system, including component design, data flows, state management, and security mechanisms.

## System Components

### 1. Smart Contracts Layer

#### Chain A (Lock Chain)

```
VaultToken (ERC20)
    │
    ├─> BridgeLock
    │    ├─ lock(amount) → Locked event
    │    ├─ unlock(user, amount, nonce) → Unlocked event
    │    └─ Nonce replay protection
    │
    └─> GovernanceEmergency
         ├─ pauseBridge()
         ├─ unpauseBridge()
         └─ Pause state management
```

**VaultToken**: Standard ERC20 representing the original asset. Owned by deployer initially, transferred to users for testing/demo.

**BridgeLock**: 
- Holds locked tokens in escrow
- Maps locked tokens to user → amount
- Emits `Locked(user, amount, nonce, timestamp)` on lock
- Emits `Unlocked(user, amount, nonce, timestamp)` on unlock
- Nonce validation: `processedNonces[keccak256(user, nonce, chainId)]`
- Ownable: Only owner (GovernanceEmergency) can unlock
- Pausable: Can pause locking via Pausable pattern

**GovernanceEmergency**:
- Acts as owner of BridgeLock
- Can pause/unpause BridgeLock via governance signals
- Tracks bridge pause state
- Emits `EmergencyPaused/EmergencyUnpaused` events

#### Chain B (Mint Chain)

```
WrappedVaultToken (ERC20)
    │
    ├─> BridgeMint
    │    ├─ mint(user, amount, nonce) → Minted event
    │    ├─ burn(amount) → Burned event
    │    └─ Nonce replay protection
    │
    └─> GovernanceVoting
         ├─ createProposal(type, requiredVotes)
         ├─ vote(proposalId)
         └─ ProposalPassed event
```

**WrappedVaultToken**: ERC20 representing wrapped assets. Minted by BridgeMint on lock receipt.

**BridgeMint**:
- Mints wrapped tokens
- Burns wrapped tokens on unlock request
- Emits `Minted(user, amount, nonce, timestamp)` on mint
- Emits `Burned(user, amount, nonce, timestamp)` on burn
- Nonce validation: `processedNonces[keccak256(user, nonce, chainId)]`
- Ownable: Only owner (relayer) can mint
- Pausable: Can pause minting/burning

**GovernanceVoting**:
- Governance contract for cross-chain decisions
- Tracks proposals with voting thresholds
- Emits `ProposalPassed(proposalId, proposalType, timestamp)` when threshold reached
- Proposal types: 0 = PauseBridge, 1 = UnpauseBridge, 2 = UpdateThreshold

### 2. Relayer Service (Node.js)

```
RelayerListener
    │
    ├─ EventListener
    │   ├─ chainAProvider (JsonRpcProvider)
    │   └─ chainBProvider (JsonRpcProvider)
    │
    ├─ EventProcessor
    │   ├─ Chain A: Locked, Unlocked
    │   ├─ Chain B: Burned, Minted, ProposalPassed
    │   └─ Nonce tracking
    │
    ├─ TransactionExecutor
    │   ├─ chainASigner (Wallet)
    │   └─ chainBSigner (Wallet)
    │
    └─ Database (SQLite)
        ├─ processed_events
        ├─ relayer_state
        ├─ pending_transactions
        └─ processed_nonces
```

**RelayerListener**: Main orchestrator class
- Manages event listeners on both chains
- Coordinates transaction processing
- Handles crash recovery

**Event Listener**:
- Polls each chain at configurable interval (default 5s)
- Tracks last processed block number per chain
- Waits for confirmation blocks before processing (default 3)
- Prevents reprocessing via event deduplication

**Event Processor**:
- Parses contract events using ABIs
- Creates pending transactions for relayer action
- Records events in SQLite for idempotency

**Transaction Executor**:
- Executes pending transactions on remote chains
- Retries failed transactions (max 5 retries)
- Records transaction results
- Updates nonce tracking database

**Database Layer**:
- SQLite with WAL mode for ACID compliance
- Persistent storage across crashes
- Enables state recovery after restart

### 3. Docker Environment

```
docker-compose.yml
    │
    ├─ chain-a (ethereumjs-devnet)
    │   ├─ Port 8545
    │   ├─ ChainID 1111
    │   └─ Health check
    │
    ├─ chain-b (ethereumjs-devnet)
    │   ├─ Port 9545
    │   ├─ ChainID 2222
    │   └─ Health check
    │
    └─ relayer (Node.js)
        ├─ Depends on chain-a (healthy)
        ├─ Depends on chain-b (healthy)
        ├─ Mount volumes for persistence
        └─ Environment variables
```

## Data Flow

### Lock → Mint Flow (Normal Operation)

```
User (Chain A)
    │
    ├─ 1. approve(BridgeLock, amount)
    │
    ├─ 2. BridgeLock.lock(amount)
    │       ├─ transferFrom(user, bridge, amount) ✓
    │       ├─ nonce = nextNonce++ (e.g., 1)
    │       ├─ userNonces[user] = 1
    │       └─ emit Locked(user, amount, 1, timestamp)
    │
Relayer (Listener)
    │
    ├─ 3. Polls Chain A (block confirmationBlocks+1)
    │       ├─ getLogs for BridgeLock.Locked events
    │       ├─ Parses event: user, amount, nonce=1
    │
    ├─ 4. Check idempotency
    │       ├─ db.isEventProcessed(txHash, logIndex) → false (first time)
    │       ├─ db.recordProcessedEvent(...)
    │
    ├─ 5. Create pending transaction
    │       └─ db.recordPendingTransaction(chainB, 'Mint', {user, amount, nonce})
    │
    ├─ 6. Process pending transaction
    │       ├─ db.isNonceProcessed(chainB, user, nonce) → false (first time)
    │       │
Chain B (Mint)
    │   ├─ BridgeMint.mint(user, amount, nonce)
    │   │       ├─ nonceKey = keccak256(user, nonce, chainId)
    │   │       ├─ require(!processedNonces[nonceKey]) ✓
    │   │       ├─ processedNonces[nonceKey] = true
    │   │       ├─ wrappedToken.mint(user, amount)
    │   │       └─ emit Minted(user, amount, nonce, timestamp)
    │   │
    └─ 7. Mark complete
            ├─ db.recordProcessedNonce(chainB, user, nonce)
            └─ db.markTransactionCompleted(txId)

Result: User has wrapped tokens on Chain B
Invariant: lockedBalance == wrappedSupply ✓
```

### Burn → Unlock Flow

```
User (Chain B)
    │
    ├─ 1. approve(BridgeMint, amount)
    │
    ├─ 2. BridgeMint.burn(amount)
    │       ├─ nonce = nextNonce++ (e.g., 2)
    │       ├─ userNonces[user] = 2
    │       ├─ wrappedToken.burn(user, amount)
    │       └─ emit Burned(user, amount, 2, timestamp)
    │
Relayer (Listener)
    │
    ├─ 3. Polls Chain B (block confirmationBlocks+1)
    │       ├─ getLogs for BridgeMint.Burned events
    │       ├─ Parses event: user, amount, nonce=2
    │
    ├─ 4. Record event
    │       ├─ db.recordProcessedEvent(chainB, 'Burned', ...)
    │
    ├─ 5. Create pending transaction
    │       └─ db.recordPendingTransaction(chainA, 'Unlock', {user, amount, nonce})
    │
    ├─ 6. Process pending transaction
    │       ├─ db.isNonceProcessed(chainA, user, nonce) → false
    │       │
Chain A (Unlock)
    │   ├─ BridgeLock.unlock(user, amount, nonce)
    │   │       ├─ nonceKey = keccak256(user, nonce, chainId)
    │   │       ├─ require(!processedNonces[nonceKey]) ✓
    │   │       ├─ processedNonces[nonceKey] = true
    │   │       ├─ vaultToken.transfer(user, amount)
    │   │       └─ emit Unlocked(user, amount, nonce, timestamp)
    │   │
    └─ 7. Mark complete
            ├─ db.recordProcessedNonce(chainA, user, nonce)
            └─ db.markTransactionCompleted(txId)

Result: User has original tokens on Chain A
Invariant: lockedBalance == wrappedSupply ✓
```

### Governance Pause Flow

```
Governance (Chain B)
    │
    ├─ 1. GovernanceVoting.createProposal(PauseBridge, requiredVotes=N)
    │       └─ emit ProposalCreated(proposalId=1, type=0, ...)
    │
    ├─ 2. Users vote N times
    │       ├─ vote(1)
    │       ├─ vote(1)
    │       └─ ...
    │
    ├─ 3. Threshold reached
    │       ├─ proposal.votes >= requiredVotes
    │       ├─ proposal.executed = true
    │       └─ emit ProposalPassed(proposalId=1, type=0, ...)
    │
Relayer (Listener)
    │
    ├─ 4. Polls Chain B
    │       ├─ getLogs for GovernanceVoting.ProposalPassed
    │       ├─ Parses: proposalId=1, type=0 (PauseBridge)
    │
    ├─ 5. Create pending transaction
    │       └─ db.recordPendingTransaction(chainA, 'PauseBridge', {proposalId})
    │
    ├─ 6. Process transaction
    │       │
Chain A (Emergency)
    │   └─ GovernanceEmergency.pauseBridge()
    │           ├─ BridgeLock.pause()
    │           ├─ isBridgePaused = true
    │           └─ emit EmergencyPaused(...)
    │
    └─ 7. Mark complete
            └─ db.markTransactionCompleted(txId)

Result: BridgeLock is paused on Chain A
Effect: lock() reverts with "Pausable: paused"
```

## State Management

### Relayer State (SQLite)

```sql
-- Track last processed block per chain
relayer_state:
  id: 1 (singleton)
  last_block_chain_a: uint256
  last_block_chain_b: uint256
  updated_at: datetime

-- Events already processed (idempotency)
processed_events:
  id: auto
  chain_id: uint256 (1111 or 2222)
  event_type: string ('Locked', 'Burned', 'ProposalPassed', etc.)
  transaction_hash: string (0x...)
  block_number: uint256
  log_index: uint256 (UNIQUE with tx_hash)
  user_address: string (0x...)
  amount: string (big number as string)
  nonce: uint256
  processed_at: datetime

-- Pending transactions awaiting execution
pending_transactions:
  id: auto
  chain_id: uint256
  transaction_type: string ('Mint', 'Unlock', 'PauseBridge')
  transaction_data: json ({user, amount, nonce})
  status: enum ('pending', 'completed', 'failed')
  retry_count: uint256 (0-5)
  last_retry_at: datetime
  error_message: string
  created_at: datetime
  updated_at: datetime

-- Processed nonces (idempotency on-chain)
processed_nonces:
  id: auto
  chain_id: uint256
  user_address: string
  nonce: uint256 (UNIQUE with chain_id, user_address)
  processed_at: datetime
```

### On-Chain State

#### Chain A (BridgeLock)

```solidity
mapping(bytes32 => bool) public processedNonces;
  key: keccak256(abi.encodePacked(user, nonce, chainId))
  
mapping(address => uint256) public userNonces;
  tracks latest nonce per user
```

#### Chain B (BridgeMint)

```solidity
mapping(bytes32 => bool) public processedNonces;
  key: keccak256(abi.encodePacked(user, nonce, chainId))
  
mapping(address => uint256) public userNonces;
  tracks latest nonce per user
```

## Replay Attack Prevention

### Threat Model

1. **Replay on Same Chain**: Attacker submits same transaction twice
   - **Solution**: Nonce validation in smart contract

2. **Cross-Chain Replay**: Attacker submits nonce from Chain A event on Chain B
   - **Solution**: Chain ID encoded in nonce key: `keccak256(user, nonce, chainId)`

3. **Double-Mint/Unlock**: Relayer executes same transaction twice
   - **Solution**: Database tracking with ACID transactions

### Implementation Details

#### On-Chain Protection

```solidity
bytes32 nonceKey = keccak256(abi.encodePacked(user, nonce, block.chainid));
require(!processedNonces[nonceKey], "Nonce already processed");
processedNonces[nonceKey] = true;  // Mark as processed
```

**Key Features**:
- Uses Solidity's `block.chainid` (safe from manipulation)
- Mapping is atomic (no partial writes)
- Zero gas cost for checks

#### Off-Chain Protection (Relayer)

```javascript
// Before executing transaction
if (db.isNonceProcessed(chainId, user, nonce)) {
  db.markTransactionCompleted(txId);  // Skip, already done
  return;
}

// Execute transaction (may take time)
await bridgeMint.mint(user, amount, nonce);

// Record as processed (SQLite ACID)
db.recordProcessedNonce(chainId, user, nonce);
```

**Key Features**:
- Checks database before execution
- Idempotent: safe to retry
- ACID transactions ensure consistency

## Error Handling

### Smart Contract Errors

```solidity
require(amount > 0, "Amount must be > 0");
require(!processedNonces[nonceKey], "Nonce already processed");
require(vaultToken.transfer(...), "Transfer failed");
require(success, "Unlock failed");
```

### Relayer Error Handling

```javascript
try {
  await processPendingTransaction(pendingTx);
  db.markTransactionCompleted(txId);
} catch (error) {
  if (pendingTx.retryCount >= 5) {
    db.markTransactionFailed(txId, error.message);
  } else {
    db.incrementRetryCount(txId);
  }
}
```

**Strategies**:
- Retry up to 5 times before marking failed
- Log errors with context
- Persist state before/after operations
- Continue processing other pending transactions

## Crash Recovery

### Scenario: Relayer Crashes During Transaction Execution

```
Time  Event
─────────────────────────────────────────────
T0    Relayer detects Locked event on Chain A
T1    Records in processed_events
T2    Creates pending transaction (Mint)
T3    Starts executing mint() on Chain B
T4    Transaction submitted, awaiting 3 confirmations
T5    ⚠️  CRASH - Process dies, database not updated
T6    User restarts relayer
T7    Relayer reconnects to database
T8    Loads pending transactions (Mint still pending)
T9    Checks if nonce processed: db.isNonceProcessed(chainB, user, nonce) → true ✓
T10   On-chain check: processedNonces[nonceKey] → true ✓
T11   Skips retransmission
T12   Marks transaction completed
```

**Recovery Mechanism**:
1. Load pending transactions from SQLite
2. Check if nonce already processed on-chain
3. Resume from exact failure point
4. No double-execution due to nonce protection

## Performance Characteristics

### Throughput

- **Event Processing**: ~100 events/minute (5s poll interval)
- **Transaction Processing**: Limited by chain confirmation time
  - Chain A lock → Chain B mint: 3 blocks A + 3 blocks B = ~1-2 mins
  - Chain B burn → Chain A unlock: Similar timing

### Latency

- **Event Detection**: ~5 seconds (poll interval)
- **Confirmation Wait**: ~15-30 seconds (3 blocks × 5-10s blocks)
- **Total Latency**: ~20-40 seconds end-to-end

### Storage

- **SQLite Database**: ~1MB per 10,000 events
- **Disk I/O**: WAL mode batches writes
- **Memory**: Minimal (streaming event processing)

## Security Assumptions

1. **RPC Provider Trust**: Assumes RPC providers are honest
   - Mitigation: Multiple RPC endpoints, merkle proofs

2. **Relayer Honesty**: Assumes relayer follows protocol
   - Mitigation: Governance oversight, multiple relayers

3. **Chain Liveness**: Assumes both chains remain live
   - Mitigation: Manual intervention on outages

4. **Key Management**: Assumes private keys are secure
   - Mitigation: Hardware wallets, HSM

## Future Enhancements

1. **Multi-Relayer**: Support multiple competing relayers
2. **Fraud Proofs**: Challenge invalid relayer transactions
3. **Light Clients**: Verify chain state without full RPC
4. **Liquidity Pools**: Enable instant swaps without waiting
5. **Fee Markets**: Governance-controlled fee structure
6. **Asset Diversification**: Bridge multiple tokens
