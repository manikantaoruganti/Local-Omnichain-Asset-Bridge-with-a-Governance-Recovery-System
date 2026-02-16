// File: contracts/chainB/GovernanceVoting.sol
pragma solidity ^0.8.20;

import '@openzeppelin/contracts/access/Ownable.sol';

contract GovernanceVoting is Ownable {
  uint256 public proposalCounter = 0;

  enum ProposalType {
    PauseBridge,
    UnpauseBridge,
    UpdateThreshold
  }

  struct Proposal {
    uint256 id;
    ProposalType proposalType;
    uint256 votes;
    uint256 requiredVotes;
    bool executed;
    uint256 createdAt;
  }

  mapping(uint256 => Proposal) public proposals;
  mapping(uint256 => mapping(address => bool)) public hasVoted;

  uint256 public votingThreshold = 10e18;

  event ProposalCreated(
    uint256 indexed proposalId,
    uint8 proposalType,
    uint256 requiredVotes,
    uint256 timestamp
  );

  event ProposalPassed(
    uint256 indexed proposalId,
    uint8 proposalType,
    uint256 timestamp
  );

  event VoteCasted(
    uint256 indexed proposalId,
    address indexed voter,
    uint256 timestamp
  );

  function createProposal(
    ProposalType proposalType,
    uint256 requiredVotes
  ) external onlyOwner returns (uint256) {
    uint256 proposalId = proposalCounter++;

    proposals[proposalId] = Proposal({
      id: proposalId,
      proposalType: proposalType,
      votes: 0,
      requiredVotes: requiredVotes,
      executed: false,
      createdAt: block.timestamp
    });

    emit ProposalCreated(
      proposalId,
      uint8(proposalType),
      requiredVotes,
      block.timestamp
    );

    return proposalId;
  }

  function vote(uint256 proposalId) external {
    require(proposalId < proposalCounter, 'Invalid proposal');
    Proposal storage proposal = proposals[proposalId];

    require(!proposal.executed, 'Proposal already executed');
    require(!hasVoted[proposalId][msg.sender], 'Already voted');

    hasVoted[proposalId][msg.sender] = true;
    proposal.votes += 1;

    emit VoteCasted(proposalId, msg.sender, block.timestamp);

    if (proposal.votes >= proposal.requiredVotes && !proposal.executed) {
      proposal.executed = true;
      emit ProposalPassed(
        proposalId,
        uint8(proposal.proposalType),
        block.timestamp
      );
    }
  }

  function getProposal(uint256 proposalId)
    external
    view
    returns (Proposal memory)
  {
    require(proposalId < proposalCounter, 'Invalid proposal');
    return proposals[proposalId];
  }
}
