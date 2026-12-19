// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Launches shaped differently from the fixtures, used to test that Tell does not depend on
// the fixtures' layout: other function names, other argument orders, packed encoding, a token
// deposit, and no events. TEST CODE. Unaudited.

contract MiniToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    event Transfer(address indexed from, address indexed to, uint256 value);

    function mint(address to, uint256 value) external {
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        allowance[from][msg.sender] -= value;
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
        return true;
    }
}

/// Sound, but nothing like the fixtures: token deposit, packed encoding, sender first,
/// salt before amount in the reveal call.
contract PackedTokenLaunch {
    MiniToken public immutable token;
    uint256 public constant DEPOSIT = 1000e18;
    uint256 public immutable commitEnd;
    mapping(address => bytes32) public sealedBid;
    mapping(address => uint256) public opened;
    event BidPlaced(address indexed who, bytes32 sealedBid);
    event BidOpened(address indexed who, uint256 amount);

    constructor(MiniToken t, uint256 commitSeconds) {
        token = t;
        commitEnd = block.timestamp + commitSeconds;
    }

    function placeBid(bytes32 h) external {
        require(block.timestamp < commitEnd && sealedBid[msg.sender] == 0, "closed");
        sealedBid[msg.sender] = h;
        token.transferFrom(msg.sender, address(this), DEPOSIT);
        emit BidPlaced(msg.sender, h);
    }

    function open(bytes32 salt, uint256 amount) external {
        require(block.timestamp >= commitEnd, "early");
        require(keccak256(abi.encodePacked(msg.sender, amount, salt)) == sealedBid[msg.sender], "bad");
        require(amount <= DEPOSIT && opened[msg.sender] == 0, "bad");
        opened[msg.sender] = amount;
        emit BidOpened(msg.sender, amount);
    }
}

/// Unsalted and bound to the sender, and it emits no events at all.
contract SilentLaunch {
    uint256 public immutable commitEnd;
    mapping(address => bytes32) public sealedBid;
    mapping(address => uint256) public opened;

    constructor(uint256 commitSeconds) {
        commitEnd = block.timestamp + commitSeconds;
    }

    function placeBid(bytes32 h) external payable {
        require(block.timestamp < commitEnd && sealedBid[msg.sender] == 0 && msg.value == 5 ether, "closed");
        sealedBid[msg.sender] = h;
    }

    function open(uint256 amount) external {
        require(block.timestamp >= commitEnd, "early");
        require(keccak256(abi.encode(msg.sender, amount)) == sealedBid[msg.sender], "bad");
        opened[msg.sender] = amount;
    }
}
