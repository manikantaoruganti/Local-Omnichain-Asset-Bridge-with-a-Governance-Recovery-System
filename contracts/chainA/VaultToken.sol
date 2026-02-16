// File: contracts/chainA/VaultToken.sol
pragma solidity ^0.8.20;

import '@openzeppelin/contracts/token/ERC20/ERC20.sol';
import '@openzeppelin/contracts/access/Ownable.sol';

contract VaultToken is ERC20, Ownable {
  constructor(uint256 initialSupply) ERC20('VaultToken', 'VAULT') {
    _mint(msg.sender, initialSupply);
  }

  function mint(address to, uint256 amount) external onlyOwner {
    _mint(to, amount);
  }

  function burn(uint256 amount) external {
    _burn(msg.sender, amount);
  }
}
