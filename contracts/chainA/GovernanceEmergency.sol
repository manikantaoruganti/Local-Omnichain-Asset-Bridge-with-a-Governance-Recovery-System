// File: contracts/chainA/GovernanceEmergency.sol
pragma solidity ^0.8.20;

import '@openzeppelin/contracts/access/Ownable.sol';

interface IBridgeLock {
  function pause() external;
  function unpause() external;
}

contract GovernanceEmergency is Ownable {
  IBridgeLock public bridgeLock;
  bool public isBridgePaused;

  event EmergencyPaused(uint256 timestamp);
  event EmergencyUnpaused(uint256 timestamp);

  constructor(address _bridgeLock) {
    bridgeLock = IBridgeLock(_bridgeLock);
    isBridgePaused = false;
  }

  function pauseBridge() external onlyOwner {
    require(!isBridgePaused, 'Bridge already paused');
    bridgeLock.pause();
    isBridgePaused = true;
    emit EmergencyPaused(block.timestamp);
  }

  function unpauseBridge() external onlyOwner {
    require(isBridgePaused, 'Bridge not paused');
    bridgeLock.unpause();
    isBridgePaused = false;
    emit EmergencyUnpaused(block.timestamp);
  }
}
