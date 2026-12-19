// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title LaunchBase
/// @notice Shared skeleton for the Tell fixtures: a commit-reveal raise with a hard cap.
///         Bidders commit during the commit window, reveal during the reveal window, and
///         settle afterwards. If revealed demand exceeds the cap, everyone is filled pro rata
///         at the same price. No token is minted: `allocation` records what a real launcher
///         would hand to its token module. FIXTURE CODE. Unaudited. Test assets only.
abstract contract LaunchBase {
    uint256 public immutable commitEnd;
    uint256 public immutable revealEnd;
    uint256 public immutable raiseCap;

    uint256 public totalRevealed;

    mapping(address => bytes32) public commitmentOf;
    mapping(address => uint256) public depositOf;
    mapping(address => uint256) public revealedOf;
    mapping(address => bool) public hasRevealed;
    mapping(address => bool) public settled;
    mapping(address => uint256) public allocation;

    event Committed(address indexed bidder, bytes32 commitment);
    event Revealed(address indexed bidder, uint256 amount);
    event Settled(address indexed bidder, uint256 paid, uint256 refunded);

    error Phase();
    error BadDeposit();
    error BadReveal();
    error Already();

    constructor(uint256 commitSeconds, uint256 revealSeconds, uint256 cap) {
        commitEnd = block.timestamp + commitSeconds;
        revealEnd = commitEnd + revealSeconds;
        raiseCap = cap;
    }

    function _commit(bytes32 c) internal {
        if (block.timestamp >= commitEnd) revert Phase();
        if (commitmentOf[msg.sender] != bytes32(0)) revert Already();
        commitmentOf[msg.sender] = c;
        depositOf[msg.sender] = msg.value;
        emit Committed(msg.sender, c);
    }

    function _reveal(uint256 amount) internal {
        if (block.timestamp < commitEnd || block.timestamp >= revealEnd) revert Phase();
        if (hasRevealed[msg.sender]) revert Already();
        if (amount > depositOf[msg.sender]) revert BadReveal();
        hasRevealed[msg.sender] = true;
        revealedOf[msg.sender] = amount;
        totalRevealed += amount;
        emit Revealed(msg.sender, amount);
    }

    /// @dev Fraction of the deposit, in basis points, kept from a bidder who never revealed.
    function _noRevealPenaltyBps() internal pure virtual returns (uint256);

    function settle() external {
        if (block.timestamp < revealEnd) revert Phase();
        if (settled[msg.sender]) revert Already();
        settled[msg.sender] = true;
        uint256 deposit = depositOf[msg.sender];
        uint256 paid;
        if (hasRevealed[msg.sender]) {
            uint256 bid = revealedOf[msg.sender];
            paid = totalRevealed > raiseCap ? (bid * raiseCap) / totalRevealed : bid;
            allocation[msg.sender] = paid;
        } else {
            paid = (deposit * _noRevealPenaltyBps()) / 10_000;
        }
        uint256 refund = deposit - paid;
        emit Settled(msg.sender, paid, refund);
        if (refund > 0) {
            (bool ok, ) = msg.sender.call{value: refund}("");
            require(ok, "refund failed");
        }
    }
}
