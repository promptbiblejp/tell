// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {LaunchBase} from "./LaunchBase.sol";

// Seven sealed-bid launches. Six of them leak in one specific way each; the last one is the
// reference that Tell passes. FIXTURE CODE. Unaudited. Test assets only. Do not deploy for real use.

/// Leak: the commitment is the hash of the amount alone. Amounts are guessable, so the
/// hash can be reversed by trying them.
contract NakedHashLaunch is LaunchBase {
    uint256 public constant DEPOSIT = 5 ether;

    constructor(uint256 c, uint256 r, uint256 cap) LaunchBase(c, r, cap) {}

    function commit(bytes32 commitment) external payable {
        if (msg.value != DEPOSIT) revert BadDeposit();
        _commit(commitment);
    }

    function reveal(uint256 amount) external {
        if (keccak256(abi.encode(amount)) != commitmentOf[msg.sender]) revert BadReveal();
        _reveal(amount);
    }

    function _noRevealPenaltyBps() internal pure override returns (uint256) { return 10_000; }
}

/// Leak: the commitment is sound, but each bidder deposits exactly the bid. The amount is
/// written in the value field of the commit transaction.
contract ValueTellLaunch is LaunchBase {
    constructor(uint256 c, uint256 r, uint256 cap) LaunchBase(c, r, cap) {}

    function commit(bytes32 commitment) external payable {
        if (msg.value == 0) revert BadDeposit();
        _commit(commitment);
    }

    function reveal(uint256 amount, bytes32 salt) external {
        bytes32 expected = keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid));
        if (expected != commitmentOf[msg.sender]) revert BadReveal();
        if (amount != depositOf[msg.sender]) revert BadReveal();
        _reveal(amount);
    }

    function _noRevealPenaltyBps() internal pure override returns (uint256) { return 10_000; }
}

/// Leak: the commitment is sound and the deposit is uniform, but the launch also takes a
/// spending cap in the clear and keeps it in a variable marked `private`.
contract PrivateCapLaunch is LaunchBase {
    uint256 public constant DEPOSIT = 5 ether;
    mapping(address => uint256) private spendCap;

    constructor(uint256 c, uint256 r, uint256 cap) LaunchBase(c, r, cap) {}

    function commit(bytes32 commitment, uint256 cap_) external payable {
        if (msg.value != DEPOSIT) revert BadDeposit();
        spendCap[msg.sender] = cap_;
        _commit(commitment);
    }

    function reveal(uint256 amount, bytes32 salt) external {
        bytes32 expected = keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid));
        if (expected != commitmentOf[msg.sender]) revert BadReveal();
        if (amount > spendCap[msg.sender]) revert BadReveal();
        _reveal(amount);
    }

    function _noRevealPenaltyBps() internal pure override returns (uint256) { return 10_000; }
}

/// Leak: the commitment does not include the bidder. Anyone can resubmit another bidder's
/// commitment and later replay that bidder's reveal: a copy of a bid they cannot read.
contract CopycatLaunch is LaunchBase {
    uint256 public constant DEPOSIT = 5 ether;

    constructor(uint256 c, uint256 r, uint256 cap) LaunchBase(c, r, cap) {}

    function commit(bytes32 commitment) external payable {
        if (msg.value != DEPOSIT) revert BadDeposit();
        _commit(commitment);
    }

    function reveal(uint256 amount, bytes32 salt) external {
        if (keccak256(abi.encode(amount, salt)) != commitmentOf[msg.sender]) revert BadReveal();
        _reveal(amount);
    }

    function _noRevealPenaltyBps() internal pure override returns (uint256) { return 10_000; }
}

/// Leak: a bidder who never reveals gets the whole deposit back. Reveals are public as they
/// land, so the last bidder can read everyone else and walk away for free.
contract FreeOptionLaunch is LaunchBase {
    uint256 public constant DEPOSIT = 5 ether;

    constructor(uint256 c, uint256 r, uint256 cap) LaunchBase(c, r, cap) {}

    function commit(bytes32 commitment) external payable {
        if (msg.value != DEPOSIT) revert BadDeposit();
        _commit(commitment);
    }

    function reveal(uint256 amount, bytes32 salt) external {
        bytes32 expected = keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid));
        if (expected != commitmentOf[msg.sender]) revert BadReveal();
        _reveal(amount);
    }

    function _noRevealPenaltyBps() internal pure override returns (uint256) { return 0; }
}

/// Leak: the commitment is salted, but the salt is a one-byte counter. The salt adds eight
/// bits, which is not enough to stop a search.
contract WeakSaltLaunch is LaunchBase {
    uint256 public constant DEPOSIT = 5 ether;

    constructor(uint256 c, uint256 r, uint256 cap) LaunchBase(c, r, cap) {}

    function commit(bytes32 commitment) external payable {
        if (msg.value != DEPOSIT) revert BadDeposit();
        _commit(commitment);
    }

    function reveal(uint256 amount, uint8 nonce) external {
        if (keccak256(abi.encode(amount, nonce, msg.sender)) != commitmentOf[msg.sender]) revert BadReveal();
        _reveal(amount);
    }

    function _noRevealPenaltyBps() internal pure override returns (uint256) { return 10_000; }
}

/// Reference: 32-byte salt, commitment bound to bidder, contract and chain, uniform deposit,
/// and a bidder who never reveals forfeits the deposit.
contract SoundLaunch is LaunchBase {
    uint256 public constant DEPOSIT = 5 ether;

    constructor(uint256 c, uint256 r, uint256 cap) LaunchBase(c, r, cap) {}

    function commit(bytes32 commitment) external payable {
        if (msg.value != DEPOSIT) revert BadDeposit();
        _commit(commitment);
    }

    function reveal(uint256 amount, bytes32 salt) external {
        bytes32 expected = keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid));
        if (expected != commitmentOf[msg.sender]) revert BadReveal();
        _reveal(amount);
    }

    function _noRevealPenaltyBps() internal pure override returns (uint256) { return 10_000; }
}
