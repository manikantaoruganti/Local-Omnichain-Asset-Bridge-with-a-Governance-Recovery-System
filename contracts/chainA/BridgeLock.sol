// File: contracts/chainA/BridgeLock.sol
pragma solidity ^0.8.20;

import '@openzeppelin/contracts/token/ERC20/IERC20.sol';
import '@openzeppelin/contracts/access/Ownable.sol';
import '@openzeppelin/contracts/security/Pausable.sol';

contract BridgeLock is Ownable, Pausable {
  IERC20 public vaultToken;
  uint256 public nextNonce = 1;
  mapping(bytes32 => bool) public processedNonces;
  mapping(address => uint256) public userNonces;

  event Locked(
    address indexed user,
    uint256 amount,
    uint256 nonce,
    uint256 timestamp
  );

  event Unlocked(
    address indexed user,
    uint256 amount,
    uint256 nonce,
    uint256 timestamp
  );

  constructor(address _vaultToken) {
    vaultToken = IERC20(_vaultToken);
  }

  function lock(uint256 amount) external whenNotPaused returns (uint256 nonce) {
    require(amount > 0, 'Amount must be > 0');
    require(
      vaultToken.transferFrom(msg.sender, address(this), amount),
      'Transfer failed'
    );

    nonce = nextNonce++;
    userNonces[msg.sender] = nonce;

    emit Locked(msg.sender, amount, nonce, block.timestamp);
    return nonce;
  }

  function unlock(
    address user,
    uint256 amount,
    uint256 nonce
  ) external onlyOwner {
    require(amount > 0, 'Amount must be > 0');

    bytes32 nonceKey = keccak256(abi.encodePacked(user, nonce, block.chainid));
    require(!processedNonces[nonceKey], 'Nonce already processed');

    processedNonces[nonceKey] = true;

    require(vaultToken.transfer(user, amount), 'Transfer failed');

    emit Unlocked(user, amount, nonce, block.timestamp);
  }

  function getLockedBalance() external view returns (uint256) {
    return vaultToken.balanceOf(address(this));
  }

  function pause() external onlyOwner {
    _pause();
  }

  function unpause() external onlyOwner {
    _unpause();
  }
}
