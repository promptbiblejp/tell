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

/// The layout deployed launches use, and the first Tell could not read: a version string,
/// the chain id and the contract ahead of the arguments, the sender among them, and arguments
/// that are neither the amount nor the salt. One address may bid in several rounds.
contract DomainLaunch {
    string public constant VERSION = "domain-v1";
    uint256 public constant DEPOSIT = 2 ether;
    uint256 public immutable commitEnd;
    mapping(address => mapping(uint256 => bytes32)) public sealedBid;
    mapping(address => mapping(uint256 => uint256)) public opened;
    event BidPlaced(address indexed who, uint256 round, bytes32 sealedBid);
    event BidOpened(address indexed who, uint256 round, uint256 amount);

    constructor(uint256 commitSeconds) {
        commitEnd = block.timestamp + commitSeconds;
    }

    function commitmentOf(uint256 round, address who, uint256 limit, uint256 amount, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(VERSION, block.chainid, address(this), round, who, limit, amount, salt));
    }

    function placeBid(uint256 round, bytes32 h) external payable {
        require(block.timestamp < commitEnd && sealedBid[msg.sender][round] == 0 && msg.value == DEPOSIT, "closed");
        sealedBid[msg.sender][round] = h;
        emit BidPlaced(msg.sender, round, h);
    }

    function open(uint256 round, uint256 limit, uint256 amount, bytes32 salt) external {
        require(block.timestamp >= commitEnd && opened[msg.sender][round] == 0, "early");
        require(commitmentOf(round, msg.sender, limit, amount, salt) == sealedBid[msg.sender][round], "bad");
        opened[msg.sender][round] = amount;
        emit BidOpened(msg.sender, round, amount);
        payable(msg.sender).transfer(DEPOSIT);
    }
}

/// A launch Tell cannot read: the hash mixes in a value kept deep in storage. Every bidder
/// reveals and is refunded. Tell must say it could not follow the reveals, and must not
/// report that silent bidders were paid back.
contract OpaqueLaunch {
    uint256 public constant DEPOSIT = 2 ether;
    uint256 public immutable commitEnd;
    mapping(uint256 => bytes32) private seeds;
    mapping(address => bytes32) public sealedBid;
    event BidPlaced(address indexed who, bytes32 sealedBid);
    event BidOpened(address indexed who, uint256 amount);

    constructor(uint256 commitSeconds) {
        commitEnd = block.timestamp + commitSeconds;
        seeds[7] = keccak256(abi.encode(block.timestamp, msg.sender));
    }

    function seed() external view returns (bytes32) {
        return seeds[7];
    }

    function placeBid(bytes32 h) external payable {
        require(block.timestamp < commitEnd && sealedBid[msg.sender] == 0 && msg.value == DEPOSIT, "closed");
        sealedBid[msg.sender] = h;
        emit BidPlaced(msg.sender, h);
    }

    function open(uint256 amount, bytes32 salt) external {
        require(block.timestamp >= commitEnd, "early");
        require(keccak256(abi.encode(seeds[7], msg.sender, amount, salt)) == sealedBid[msg.sender], "bad");
        delete sealedBid[msg.sender];
        emit BidOpened(msg.sender, amount);
        payable(msg.sender).transfer(DEPOSIT);
    }
}

/// The BlindAuction of the Solidity documentation in small: a bidder places several sealed
/// bids, some of them fake, and opens them all in one call with three arrays. The hash is
/// packed, so the bool takes one byte, and it does not include the sender.
contract BatchBlindLaunch {
    uint256 public constant DEPOSIT = 2 ether;
    uint256 public immutable commitEnd;
    mapping(address => bytes32[]) public sealedBids;
    event BidPlaced(address indexed who, bytes32 sealedBid);
    event BidOpened(address indexed who, uint256 amount, bool fake);

    constructor(uint256 commitSeconds) {
        commitEnd = block.timestamp + commitSeconds;
    }

    function bid(bytes32 h) external payable {
        require(block.timestamp < commitEnd && msg.value == DEPOSIT, "closed");
        sealedBids[msg.sender].push(h);
        emit BidPlaced(msg.sender, h);
    }

    function reveal(uint256[] calldata values, bool[] calldata fakes, bytes32[] calldata secrets) external {
        require(block.timestamp >= commitEnd, "early");
        bytes32[] storage mine = sealedBids[msg.sender];
        require(values.length == mine.length && fakes.length == mine.length && secrets.length == mine.length, "length");
        for (uint256 i = 0; i < mine.length; i++) {
            require(keccak256(abi.encodePacked(values[i], fakes[i], secrets[i])) == mine[i], "bad");
            emit BidOpened(msg.sender, values[i], fakes[i]);
        }
        delete sealedBids[msg.sender];
    }
}

/// Rounds are numbered, and the number travels beside the commitment and again beside the
/// reveal, outside the hash. Bids here are a few wei, so the round number is the larger value:
/// Tell once took it for the bid.
contract RoundLaunch {
    uint256 public constant DEPOSIT = 2 ether;
    uint256 public immutable commitEnd;
    mapping(uint256 => mapping(address => bytes32)) public sealedBid;
    event BidPlaced(uint256 round, address indexed who, bytes32 sealedBid);
    event BidOpened(uint256 round, address indexed who, uint256 amount);

    constructor(uint256 commitSeconds) {
        commitEnd = block.timestamp + commitSeconds;
    }

    function placeBid(uint256 round, bytes32 h) external payable {
        require(block.timestamp < commitEnd && msg.value == DEPOSIT, "closed");
        sealedBid[round][msg.sender] = h;
        emit BidPlaced(round, msg.sender, h);
    }

    function open(uint256 round, uint256 amount, bytes32 salt) external {
        require(block.timestamp >= commitEnd, "early");
        require(keccak256(abi.encode(msg.sender, amount, salt)) == sealedBid[round][msg.sender], "bad");
        delete sealedBid[round][msg.sender];
        emit BidOpened(round, msg.sender, amount);
    }
}

/// A board where a bid is a list of (price, quantity) pairs, sealed packed with the id of the
/// auction and a 64-bit random number. The total quantity and a memo travel in the clear, and
/// the hash does not include the sender.
contract ListBoard {
    mapping(bytes32 => mapping(address => bytes32)) public secretOf;
    event Bid(bytes32 indexed auction, address indexed who, bytes32 secret, uint64 total);
    event Opened(bytes32 indexed auction, address indexed who, uint64 random);

    function bidWithMemo(bytes32 auction, bytes32 secret, uint64 total, bytes calldata memo) external {
        require(memo.length > 0, "memo");
        secretOf[auction][msg.sender] = secret;
        emit Bid(auction, msg.sender, secret, total);
    }

    function revealBids(bytes32 auction, uint64[] calldata bids, uint64 random) external {
        require(keccak256(abi.encodePacked(auction, bids, random)) == secretOf[auction][msg.sender], "bad");
        emit Opened(auction, msg.sender, random);
    }
}

/// Bids are EIP-712 typed data and an operator opens them. The bidder sends the digest with
/// the size of the bid in the clear; later the operator posts price, maturity and salt for
/// many bids in one call, each element naming the digest it opens.
contract TypedBook {
    bytes32 constant DOMAIN_TYPE = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 constant BID_TYPE = keccak256("SealedBid(uint256 auctionId,address bidder,uint152 amount,uint104 price,uint8 maturity,bytes32 salt)");

    struct Reveal {
        bytes32 sealedBid;
        uint104 price;
        uint8 maturity;
        bytes32 salt;
    }

    struct Placed {
        address bidder;
        uint152 amount;
    }

    address public immutable operator;
    mapping(bytes32 => Placed) public placed;
    event BidCreated(uint256 indexed auctionId, address indexed bidder, bytes32 sealedBid, uint152 amount);
    event BidRevealed(bytes32 indexed sealedBid, uint104 price, uint8 maturity);

    constructor() {
        operator = msg.sender;
    }

    function eip712Domain() external view returns (bytes1, string memory, string memory, uint256, address, bytes32, uint256[] memory) {
        return (hex"0f", "TypedBook", "1", block.chainid, address(this), bytes32(0), new uint256[](0));
    }

    function digestOf(uint256 auctionId, address bidder, uint152 amount, uint104 price, uint8 maturity, bytes32 salt) public view returns (bytes32) {
        bytes32 domain = keccak256(abi.encode(DOMAIN_TYPE, keccak256("TypedBook"), keccak256("1"), block.chainid, address(this)));
        bytes32 inner = keccak256(abi.encode(BID_TYPE, auctionId, bidder, amount, price, maturity, salt));
        return keccak256(abi.encodePacked("\x19\x01", domain, inner));
    }

    function createBid(uint256 auctionId, uint152 amount, bytes32 sealedBid, bytes calldata signature) external {
        require(signature.length > 0 && placed[sealedBid].bidder == address(0), "bid");
        placed[sealedBid] = Placed(msg.sender, amount);
        emit BidCreated(auctionId, msg.sender, sealedBid, amount);
    }

    function revealBids(uint256 auctionId, uint64 batch, Reveal[] calldata reveals, bytes calldata signatures) external {
        require(msg.sender == operator && batch > 0 && signatures.length > 0, "operator");
        for (uint256 i = 0; i < reveals.length; i++) {
            Reveal calldata r = reveals[i];
            Placed memory p = placed[r.sealedBid];
            require(digestOf(auctionId, p.bidder, p.amount, r.price, r.maturity, r.salt) == r.sealedBid, "bad");
            emit BidRevealed(r.sealedBid, r.price, r.maturity);
        }
    }
}

/// A registrar in the style of the first ENS auction, in small: the bid and its opening emit
/// no event of their own, only the later finalize does. The deposit is the bid, and the hash
/// is (name, owner, value, salt).
contract QuietRegistrar {
    mapping(address => mapping(bytes32 => uint256)) public sealedBids;
    mapping(bytes32 => uint256) public highest;
    event Finalized(bytes32 indexed name, uint256 at);

    function newBid(bytes32 sealedBid) external payable {
        require(msg.value > 0, "deposit");
        sealedBids[msg.sender][sealedBid] = msg.value;
    }

    function unsealBid(bytes32 name, uint256 value, bytes32 salt) external {
        bytes32 seal = keccak256(abi.encode(name, msg.sender, value, salt));
        uint256 deposit = sealedBids[msg.sender][seal];
        require(deposit >= value && deposit > 0, "bad");
        sealedBids[msg.sender][seal] = 0;
        if (value > highest[name]) highest[name] = value;
        payable(msg.sender).transfer(deposit);
    }

    function finalize(bytes32 name) external {
        emit Finalized(name, block.timestamp);
    }
}

/// The first ENS registrar in small: the seal is sha3(name, owner, value, salt), packed, so
/// the owner takes 20 bytes in the middle of the hash. A bid may arrive together with a list
/// of name hashes to open auctions for, some of them decoys, so the call carries several
/// hash-like words and only one of them is the bid.
contract PackedRegistrar {
    mapping(address => mapping(bytes32 => uint256)) public sealedBids;
    event NewBid(bytes32 indexed seal, address indexed bidder, uint256 deposit);
    event BidRevealed(bytes32 indexed name, address indexed owner, uint256 value);

    function newBid(bytes32 seal) public payable {
        require(msg.value > 0, "deposit");
        sealedBids[msg.sender][seal] = msg.value;
        emit NewBid(seal, msg.sender, msg.value);
    }

    function startAuctionsAndBid(bytes32[] calldata names, bytes32 seal) external payable {
        require(names.length > 0, "names");
        newBid(seal);
    }

    function unsealBid(bytes32 name, uint256 value, bytes32 salt) external {
        bytes32 seal = keccak256(abi.encodePacked(name, msg.sender, value, salt));
        uint256 deposit = sealedBids[msg.sender][seal];
        require(deposit >= value && deposit > 0, "bad");
        sealedBids[msg.sender][seal] = 0;
        payable(msg.sender).transfer(deposit - value);
        emit BidRevealed(name, msg.sender, value);
    }
}
