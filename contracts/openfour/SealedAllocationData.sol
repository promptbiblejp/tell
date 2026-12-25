// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IOpenFourCustomDataModule} from "./interfaces/IOpenFourCustomDataModule.sol";
import {IOpenFourModuleSchema} from "./interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "./libraries/OpenFourTypes.sol";

/// @dev What SealedAllocationTradeModule reads from this module.
interface ISealedRound {
    function revealEnd() external view returns (uint256);
    function publicAt() external view returns (uint256);
    function shareOf(address bidder) external view returns (uint256);
    function usedOf(address bidder) external view returns (uint256);
}

/// @title SealedAllocationData
/// @notice The round book of the Sealed Allocation preset: an OpenFour CustomData module.
///
///         A bonding-curve launch rewards whoever buys first, so the opening is a race that
///         bots win. This preset replaces the race for the first tranche with sealed bids:
///
///         1. Commit   - each bidder commits to the token amount they want and posts the same
///                       bond as everyone else. Amounts are hidden.
///         2. Reveal   - bidders open their commitments. An amount above `maxBid` cannot be opened.
///         3. Exclusive- only revealed bidders may buy through OpenFourCore, each up to their
///                       share of `offered`. If demand exceeds the offer everyone is scaled down
///                       by the same factor.
///         4. Public   - anyone may buy what is left; the launch is an ordinary bonding launch.
///
///         A bid is a promise to buy. The bond comes back in proportion to how much of the
///         allocation the bidder bought during the exclusive window, so inflating a bid to win
///         a larger share costs money. A bid that is never opened forfeits the whole bond.
///
///         Every window lasts between ten minutes and seven days. The floor gives a bidder time
///         to reveal and to buy, so a creator cannot collect the bonds by closing a window at
///         once; the ceiling means the bonds cannot be locked for long.
///
///         What stays private, and until when: each bidder's amount, until that bidder reveals.
///         What is public throughout: who bid, how many bid, when, and the bond.
///
/// @dev Module rules followed: one token and one Core bound in `init`, which runs once and is
///      disabled on the implementation; hooks are Core-only and check the token; the hook
///      records what Core executed and approves nothing; `descriptor()` is stable; the schema
///      mirrors `Config`. Trade policy lives in SealedAllocationTradeModule, which only reads.
///
///      Accepted deviation: `commit`, `reveal`, `settleBond` and `sweepForfeited` are called by
///      bidders, not by Core, because Core has no entry point for an action that precedes a
///      trade. Each writes only the caller's own entry and the running totals.
///      UNAUDITED. Hackathon prototype.
contract SealedAllocationData is IOpenFourCustomDataModule, IOpenFourModuleSchema, ISealedRound {
    /// @param commitSeconds How long bidders may commit, counted from token creation.
    /// @param revealSeconds How long bidders may reveal, counted from the end of the commit window.
    /// @param exclusiveSeconds How long only allocated bidders may buy, counted from the end of the reveal window.
    /// @param bond Native coin every bidder posts with a commitment.
    /// @param offered Token amount shared out among the revealed bids.
    /// @param maxBid Largest amount one bidder may reveal.
    /// @param treasury Receiver of forfeited bonds.
    struct Config {
        uint64 commitSeconds;
        uint64 revealSeconds;
        uint64 exclusiveSeconds;
        uint256 bond;
        uint256 offered;
        uint256 maxBid;
        address treasury;
    }

    uint64 public constant MIN_WINDOW = 10 minutes;
    uint64 public constant MAX_WINDOW = 7 days;

    address public token;
    address public fourCore;
    Config public config;
    uint256 public commitEnd;
    uint256 public override revealEnd;
    uint256 public override publicAt;
    uint256 public totalRevealed;
    /// @notice Forfeited bonds waiting to be sent to the treasury.
    uint256 public forfeited;
    bool public migrated;
    uint256 public migratedAt;

    mapping(address => bytes32) public commitmentOf;
    mapping(address => uint256) public revealedOf;
    mapping(address => bool) public hasRevealed;
    mapping(address => bool) public bondSettled;
    /// @notice Tokens bought through Core during the exclusive window; counted against the allocation.
    mapping(address => uint256) public override usedOf;

    bytes private _initParams;
    string private _moduleVersion;
    bool private _initialized;

    event Committed(address indexed bidder, bytes32 commitment);
    event Revealed(address indexed bidder, uint256 amount);
    event BondSettled(address indexed bidder, uint256 returned, uint256 forfeited);
    event ForfeitsSwept(address indexed treasury, uint256 amount);

    modifier onlyFourCore() {
        require(msg.sender == fourCore, "SealedData: only fourCore");
        _;
    }

    /// @dev The implementation is never a round itself. Core initialises one proxy per token.
    constructor() {
        _initialized = true;
    }

    function init(address token_, address fourCore_, bytes calldata rawParams, string calldata moduleVersion_) external override {
        require(!_initialized, "SealedData: already initialized");
        _initialized = true;
        require(token_ != address(0) && fourCore_ != address(0), "SealedData: zero address");
        Config memory c = abi.decode(rawParams, (Config));
        require(_windowOk(c.commitSeconds) && _windowOk(c.revealSeconds) && _windowOk(c.exclusiveSeconds), "SealedData: window out of range");
        require(c.bond > 0 && c.treasury != address(0), "SealedData: bad bond");
        require(c.maxBid > 0 && c.maxBid <= c.offered && c.offered <= type(uint128).max, "SealedData: bad amounts");
        token = token_;
        fourCore = fourCore_;
        config = c;
        commitEnd = block.timestamp + c.commitSeconds;
        revealEnd = commitEnd + c.revealSeconds;
        publicAt = revealEnd + c.exclusiveSeconds;
        _initParams = rawParams;
        _moduleVersion = moduleVersion_;
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = _tag();
        return (bytes8(keccak256(bytes(tag))), tag, _moduleVersion);
    }

    function _tag() internal pure virtual returns (string memory) {
        return "module.data.sealed_allocation";
    }

    function getInitParams() external view returns (bytes memory) {
        return _initParams;
    }

    // ---- Sealed round: called by bidders ----

    function _windowOk(uint64 secs) private pure returns (bool) {
        return secs >= MIN_WINDOW && secs <= MAX_WINDOW;
    }

    /// @dev What a commitment must equal. The draft variant overrides this with a weaker hash.
    function _digest(address bidder, uint256 amount, bytes32 salt) internal view virtual returns (bytes32) {
        return keccak256(abi.encode(amount, salt, bidder, address(this), block.chainid));
    }

    function commit(bytes32 commitment) external payable {
        require(block.timestamp < commitEnd, "SealedData: commit closed");
        require(commitment != bytes32(0), "SealedData: empty commitment");
        require(commitmentOf[msg.sender] == bytes32(0), "SealedData: already committed");
        require(msg.value == config.bond, "SealedData: wrong bond");
        commitmentOf[msg.sender] = commitment;
        emit Committed(msg.sender, commitment);
    }

    function reveal(uint256 amount, bytes32 salt) external {
        require(block.timestamp >= commitEnd && block.timestamp < revealEnd, "SealedData: not reveal window");
        require(!hasRevealed[msg.sender], "SealedData: already revealed");
        require(amount > 0 && amount <= config.maxBid, "SealedData: amount out of range");
        require(_digest(msg.sender, amount, salt) == commitmentOf[msg.sender], "SealedData: bad reveal");
        hasRevealed[msg.sender] = true;
        revealedOf[msg.sender] = amount;
        totalRevealed += amount;
        emit Revealed(msg.sender, amount);
    }

    /// @notice A bidder's share of the offer. Final once the reveal window has closed.
    function shareOf(address bidder) public view override returns (uint256) {
        if (!hasRevealed[bidder]) return 0;
        uint256 bid = revealedOf[bidder];
        uint256 offered = config.offered;
        return totalRevealed > offered ? (bid * offered) / totalRevealed : bid;
    }

    /// @notice Token amount a bidder may buy during the exclusive window. Zero before it opens.
    function allocationOf(address bidder) external view returns (uint256) {
        return block.timestamp < revealEnd ? 0 : shareOf(bidder);
    }

    /// @notice How much of the bond comes back: all of it when the allocation was bought in
    ///         full, a proportional part otherwise, nothing when the bid was never opened.
    function bondRefundOf(address bidder) public view returns (uint256) {
        if (!hasRevealed[bidder]) return 0;
        uint256 bond = config.bond;
        uint256 allocation = shareOf(bidder);
        uint256 used = usedOf[bidder];
        if (allocation == 0 || used >= allocation) return bond;
        return (bond * used) / allocation;
    }

    /// @notice Settles the caller's bond once the exclusive window has closed.
    function settleBond() external {
        _settle(msg.sender);
    }

    /// @notice Settles someone else's bond. The refund still goes to the bidder.
    function settleBondFor(address bidder) external {
        _settle(bidder);
    }

    function _settle(address bidder) internal {
        require(block.timestamp >= publicAt, "SealedData: exclusive window open");
        require(commitmentOf[bidder] != bytes32(0) && !bondSettled[bidder], "SealedData: nothing to settle");
        bondSettled[bidder] = true;
        uint256 refund = bondRefundOf(bidder);
        uint256 kept = config.bond - refund;
        if (kept > 0) forfeited += kept;
        emit BondSettled(bidder, refund, kept);
        if (refund > 0) {
            (bool ok, ) = bidder.call{value: refund}("");
            require(ok, "SealedData: refund failed");
        }
    }

    /// @notice Sends the forfeited bonds collected so far to the treasury. A treasury that
    ///         cannot receive holds up only this call, never a bidder's refund.
    function sweepForfeited() external {
        uint256 amount = forfeited;
        require(amount > 0, "SealedData: nothing forfeited");
        forfeited = 0;
        address treasury = config.treasury;
        emit ForfeitsSwept(treasury, amount);
        (bool ok, ) = treasury.call{value: amount}("");
        require(ok, "SealedData: sweep failed");
    }

    // ---- Hooks: called by OpenFourCore ----

    function afterHook(OpenFourTypes.TradeHookContext calldata ctx) external override onlyFourCore {
        require(ctx.token == token, "SealedData: wrong token");
        // The one fact the round needs from a trade: tokens bought while the window is exclusive.
        // Sells, and every trade once the round is public, are not recorded, so for the rest of
        // the launch's life this hook writes nothing.
        if (!ctx.isBuy || ctx.executedAmount == 0 || ctx.timestamp >= publicAt) return;
        usedOf[ctx.trader] += ctx.executedAmount;
    }

    function onMigrate(OpenFourTypes.MigrateHookContext calldata ctx) external override onlyFourCore {
        require(ctx.token == token, "SealedData: wrong token");
        migrated = true;
        migratedAt = ctx.timestamp;
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        ParamDescriptor[] memory p = new ParamDescriptor[](7);
        p[0] = ParamDescriptor("commitSeconds", "uint64", 0, false, "Commit window (seconds)", "3600", "Bidders commit during this window.", "600", "604800");
        p[1] = ParamDescriptor("revealSeconds", "uint64", 0, false, "Reveal window (seconds)", "3600", "Bidders reveal during this window.", "600", "604800");
        p[2] = ParamDescriptor("exclusiveSeconds", "uint64", 0, false, "Exclusive window (seconds)", "3600", "Only allocated bidders may buy during this window. Afterwards anyone may.", "600", "604800");
        p[3] = ParamDescriptor("bond", "uint256", 18, false, "Bond per bidder", "0.05", "Same for every bidder. Returned in proportion to the allocation actually bought.", "", "");
        p[4] = ParamDescriptor("offered", "uint256", 18, false, "Tokens offered to the sealed round", "", "Shared pro rata among revealed bids. At most the sale amount.", "", "");
        p[5] = ParamDescriptor("maxBid", "uint256", 18, false, "Largest bid per bidder", "", "A commitment to more than this cannot be opened. At most the amount offered.", "", "");
        p[6] = ParamDescriptor("treasury", "address", 0, false, "Receiver of forfeited bonds", "", "", "", "");
        return ModuleEncodeSchema("customData", 1, p);
    }
}

/// @title SealedAllocationDraft
/// @notice The first draft of the round book, kept to show what Tell catches before submission.
///         It binds the commitment to the bidder but ignores the salt, so the only unknown in
///         the hash is the amount. DO NOT USE.
contract SealedAllocationDraft is SealedAllocationData {
    function _digest(address bidder, uint256 amount, bytes32) internal pure override returns (bytes32) {
        return keccak256(abi.encode(amount, bidder));
    }

    function _tag() internal pure override returns (string memory) {
        return "module.data.sealed_allocation_draft";
    }
}
