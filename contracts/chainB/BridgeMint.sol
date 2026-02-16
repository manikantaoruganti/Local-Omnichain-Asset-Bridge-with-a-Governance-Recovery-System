// File: contracts/chainB/BridgeMint.sol
pragma solidity ^0.8.20;

import '@openzeppelin/contracts/token/ERC20/IERC20.sol';
import '@openzeppelin/contracts/access/Ownable.sol';
import '@openzeppelin/contracts/security/Pausable.sol';

interface IWrappedVaultToken {
  function mint(address to, uint256 amount) external;
  function burn(address from, uint256 amount) external;
}

contract BridgeMint is Ownable, Pausable {
  IWrappedVaultToken public wrappedToken;
  uint256 public nextNonce = 1;
  mapping(bytes32 => bool) public processedNonces;
  mapping(address => uint256) public userNonces;

  event Minted(
    address indexed user,
    uint256 amount,
    uint256 nonce,
    uint256 timestamp
  );

  event Burned(
    address indexed user,
    uint256 amount,
    uint256 nonce,
    uint256 timestamp
  );

  constructor(address _wrappedToken) {
    wrappedToken = IWrappedVaultToken(_wrappedToken);
  }

  function mint(
    address user,
    uint256 amount,
    uint256 nonce
  ) external onlyOwner whenNotPaused {
    require(amount > 0, 'Amount must be > 0');

    bytes32 nonceKey = keccak256(abi.encodePacked(user, nonce, block.chainid));
    require(!processedNonces[nonceKey], 'Nonce already processed');

    processedNonces[nonceKey] = true;

    wrappedToken.mint(user, amount);

    emit Minted(user, amount, nonce, block.timestamp);
  }

  function burn(uint256 amount) external whenNotPaused returns (uint256 nonce) {
    require(amount > 0, 'Amount must be > 0');

    nonce = nextNonce++;
    userNonces[msg.sender] = nonce;

    wrappedToken.burn(msg.sender, amount);

    emit Burned(msg.sender, amount, nonce, block.timestamp);
    return nonce;
  }

  function getTotalWrapped() external view returns (uint256) {
    return IERC20(address(wrappedToken)).totalSupply();
  }

  function pause() external onlyOwner {
    _pause();
  }

  function unpause() external onlyOwner {
    _unpause();
  }
}
