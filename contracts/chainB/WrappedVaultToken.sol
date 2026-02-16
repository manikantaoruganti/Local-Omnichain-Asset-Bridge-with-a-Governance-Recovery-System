// File: contracts/chainB/WrappedVaultToken.sol
pragma solidity ^0.8.20;

import '@openzeppelin/contracts/token/ERC20/ERC20.sol';
import '@openzeppelin/contracts/access/Ownable.sol';

contract WrappedVaultToken is ERC20, Ownable {
  constructor() ERC20('Wrapped Vault Token', 'wVAULT') {}

  function mint(address to, uint256 amount) external onlyOwner {
    _mint(to, amount);
  }

  function burn(address from, uint256 amount) external onlyOwner {
    _burn(from, amount);
  }
}
