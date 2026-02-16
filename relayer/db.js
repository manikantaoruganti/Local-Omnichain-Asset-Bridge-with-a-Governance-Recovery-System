// File: relayer/db.js
import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

class RelayerDB {
  constructor(dbPath = './relayer/bridge.db') {
    this.dbPath = dbPath;
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.initializeTables();
  }

  initializeTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS processed_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chain_id INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        transaction_hash TEXT NOT NULL,
        block_number INTEGER NOT NULL,
        log_index INTEGER NOT NULL,
        user_address TEXT NOT NULL,
        amount TEXT NOT NULL,
        nonce INTEGER NOT NULL,
        processed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(transaction_hash, log_index)
      );

      CREATE TABLE IF NOT EXISTS relayer_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_block_chain_a INTEGER DEFAULT 0,
        last_block_chain_b INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS pending_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chain_id INTEGER NOT NULL,
        transaction_type TEXT NOT NULL,
        transaction_data TEXT NOT NULL,
        status TEXT DEFAULT 'pending',
        retry_count INTEGER DEFAULT 0,
        last_retry_at DATETIME,
        error_message TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS processed_nonces (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chain_id INTEGER NOT NULL,
        user_address TEXT NOT NULL,
        nonce INTEGER NOT NULL,
        processed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(chain_id, user_address, nonce)
      );

      INSERT OR IGNORE INTO relayer_state (id, last_block_chain_a, last_block_chain_b)
      VALUES (1, 0, 0);
    `);
  }

  recordProcessedEvent(chainId, eventType, txHash, blockNumber, logIndex, userAddress, amount, nonce) {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO processed_events 
      (chain_id, event_type, transaction_hash, block_number, log_index, user_address, amount, nonce)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    try {
      stmt.run(chainId, eventType, txHash, blockNumber, logIndex, userAddress, amount, nonce);
      return true;
    } catch (error) {
      if (error.message.includes('UNIQUE')) {
        return false;
      }
      throw error;
    }
  }

  isEventProcessed(txHash, logIndex) {
    const stmt = this.db.prepare(`
      SELECT id FROM processed_events 
      WHERE transaction_hash = ? AND log_index = ?
    `);
    return stmt.get(txHash, logIndex) !== undefined;
  }

  getLastBlockNumber(chainId) {
    const stmt = this.db.prepare(`
      SELECT last_block_chain_a, last_block_chain_b FROM relayer_state WHERE id = 1
    `);
    const row = stmt.get();

    if (chainId === 1111) {
      return row.last_block_chain_a;
    } else if (chainId === 2222) {
      return row.last_block_chain_b;
    }
    return 0;
  }

  updateLastBlockNumber(chainId, blockNumber) {
    let stmt;
    if (chainId === 1111) {
      stmt = this.db.prepare(`
        UPDATE relayer_state SET last_block_chain_a = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1
      `);
    } else if (chainId === 2222) {
      stmt = this.db.prepare(`
        UPDATE relayer_state SET last_block_chain_b = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1
      `);
    }

    if (stmt) {
      stmt.run(blockNumber);
    }
  }

  recordPendingTransaction(chainId, txType, txData) {
    const stmt = this.db.prepare(`
      INSERT INTO pending_transactions 
      (chain_id, transaction_type, transaction_data, status)
      VALUES (?, ?, ?, 'pending')
    `);

    const result = stmt.run(chainId, txType, JSON.stringify(txData));
    return result.lastInsertRowid;
  }

  getPendingTransactions(limit = 10) {
    const stmt = this.db.prepare(`
      SELECT id, chain_id, transaction_type, transaction_data, retry_count
      FROM pending_transactions
      WHERE status = 'pending'
      ORDER BY created_at ASC
      LIMIT ?
    `);

    const rows = stmt.all(limit);
    return rows.map((row) => ({
      id: row.id,
      chainId: row.chain_id,
      txType: row.transaction_type,
      txData: JSON.parse(row.transaction_data),
      retryCount: row.retry_count,
    }));
  }

  markTransactionCompleted(txId) {
    const stmt = this.db.prepare(`
      UPDATE pending_transactions 
      SET status = 'completed', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);
    stmt.run(txId);
  }

  markTransactionFailed(txId, errorMessage) {
    const stmt = this.db.prepare(`
      UPDATE pending_transactions 
      SET status = 'failed', error_message = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);
    stmt.run(errorMessage, txId);
  }

  incrementRetryCount(txId) {
    const stmt = this.db.prepare(`
      UPDATE pending_transactions 
      SET retry_count = retry_count + 1, last_retry_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);
    stmt.run(txId);
  }

  recordProcessedNonce(chainId, userAddress, nonce) {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO processed_nonces 
      (chain_id, user_address, nonce)
      VALUES (?, ?, ?)
    `);

    try {
      stmt.run(chainId, userAddress, nonce);
      return true;
    } catch (error) {
      if (error.message.includes('UNIQUE')) {
        return false;
      }
      throw error;
    }
  }

  isNonceProcessed(chainId, userAddress, nonce) {
    const stmt = this.db.prepare(`
      SELECT id FROM processed_nonces 
      WHERE chain_id = ? AND user_address = ? AND nonce = ?
    `);
    return stmt.get(chainId, userAddress, nonce) !== undefined;
  }

  getProcessedEvents(chainId, eventType = null) {
    let stmt;
    if (eventType) {
      stmt = this.db.prepare(`
        SELECT * FROM processed_events 
        WHERE chain_id = ? AND event_type = ?
        ORDER BY block_number DESC
      `);
      return stmt.all(chainId, eventType);
    }

    stmt = this.db.prepare(`
      SELECT * FROM processed_events 
      WHERE chain_id = ?
      ORDER BY block_number DESC
    `);
    return stmt.all(chainId);
  }

  close() {
    this.db.close();
  }
}

export default RelayerDB;
