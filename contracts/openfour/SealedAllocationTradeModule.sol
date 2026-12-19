// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IOpenFourTradeModule} from "./interfaces/IOpenFourTradeModule.sol";
import {IOpenFourModuleSchema} from "./interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "./libraries/OpenFourTypes.sol";

/// @dev The two reads this module needs from the rest of the preset. `customData()` is on
///      OpenFourToken; `totalPurchased` is the getter FairLaunchCustomDataModule already exposes.
interface ITokenCustomData {
    function customData() external view returns (address);
}

interface IPurchasedView {
    function totalPurchased(address trader) external view returns (uint256);
}

/// @title SealedAllocationTradeModule
/// @notice An OpenFour Trade module that decides who may buy, and how much, from sealed bids.
///
///         Before trading opens, each bidder commits to the token amount they want and posts
///         the same bond as everyone else. After the commit window they reveal. If revealed
///         demand exceeds the amount on offer, everyone is scaled down by the same factor.
///         `evaluate` then lets each bidder buy up to their allocation through OpenFourCore,
///         at the price the preset's Curve module sets.
///
///         What stays private, and until when: each bidder's amount, until the reveal window
///         opens. What is public throughout: who bid, how many bid, when, and the bond.
///         Who can verify the rules: anyone, from this contract's public state.
///
/// @dev Follows the OpenFour module rules: one token bound in `init`, stable `descriptor()`,
///      a schema that mirrors the params, `evaluate` is view-only and reports an ordinary
///      rejection as `allowed=false` with ABI-encoded `revertData`. Commit, reveal and bond
///      settlement are called by bidders directly; they are not on Core's trade path.
///      Purchases already made are read from the preset's CustomData module, as in FairLaunch.
///      UNAUDITED. Hackathon prototype. Not registered on any OpenFour Registry.
contract SealedAllocationTradeModule is IOpenFourTradeModule, IOpenFourModuleSchema {
    error SealedRoundOpen(uint256 opensAt);
    error NoAllocation(address trader);
    error AllocationUsed(address trader, uint256 purchased, uint256 allocation);
    error MissingCustomData(address token);

    /// @param commitSeconds How long bidders may commit, counted from `init`.
    /// @param revealSeconds How long bidders may reveal, counted from the end of the commit window.
    /// @param bond Native coin every bidder posts with a commitment. Returned on reveal, forfeited otherwise.
    /// @param offered Token amount shared out among the revealed bids.
    /// @param treasury Receiver of forfeited bonds.
    struct Config {
        uint64 commitSeconds;
        uint64 revealSeconds;
        uint256 bond;
        uint256 offered;
        address treasury;
    }

    address public boundToken;
    address public fourCore;
    Config public config;
    uint256 public commitEnd;
    uint256 public revealEnd;
    uint256 public totalRevealed;

    mapping(address => bytes32) public commitmentOf;
    mapping(address => uint256) public revealedOf;
    mapping(address => bool) public hasRevealed;
    mapping(address => bool) public bondSettled;

    bytes private _initParams;
    string private _moduleVersion;

    event Committed(address indexed bidder, bytes32 commitment);
    event Revealed(address indexed bidder, uint256 amount);
    event BondSettled(address indexed bidder, uint256 returned, uint256 forfeited);

    function init(address token, address fourCore_, bytes calldata rawParams, string calldata moduleVersion_) external override {
        require(fourCore == address(0), "SealedAllocation: already initialized");
        require(token != address(0) && fourCore_ != address(0), "SealedAllocation: zero address");
        Config memory c = abi.decode(rawParams, (Config));
        require(c.commitSeconds > 0 && c.revealSeconds > 0, "SealedAllocation: zero window");
        require(c.bond > 0 && c.offered > 0 && c.treasury != address(0), "SealedAllocation: bad config");
        boundToken = token;
        fourCore = fourCore_;
        config = c;
        commitEnd = block.timestamp + c.commitSeconds;
        revealEnd = commitEnd + c.revealSeconds;
        _initParams = rawParams;
        _moduleVersion = moduleVersion_;
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.trade.sealed_allocation";
        return (bytes8(keccak256(bytes(tag))), tag, _moduleVersion);
    }

    function getInitParams() external view override returns (bytes memory) {
        return _initParams;
    }

    // ---- Sealed round: called by bidders directly ----

    /// @dev What a commitment must equal. The draft variant overrides this with a weaker hash.
    function _digest(address bidder, uint256 amount, bytes32 salt) internal view virtual returns (bytes32) {
        return keccak256(abi.encode(amount, salt, bidder, address(this), block.chainid));
    }

    function commit(bytes32 commitment) external payable {
        require(block.timestamp < commitEnd, "SealedAllocation: commit closed");
        require(commitmentOf[msg.sender] == bytes32(0), "SealedAllocation: already committed");
        require(msg.value == config.bond, "SealedAllocation: wrong bond");
        commitmentOf[msg.sender] = commitment;
        emit Committed(msg.sender, commitment);
    }

    function reveal(uint256 amount, bytes32 salt) external {
        require(block.timestamp >= commitEnd && block.timestamp < revealEnd, "SealedAllocation: not reveal window");
        require(!hasRevealed[msg.sender], "SealedAllocation: already revealed");
        require(amount > 0 && _digest(msg.sender, amount, salt) == commitmentOf[msg.sender], "SealedAllocation: bad reveal");
        hasRevealed[msg.sender] = true;
        revealedOf[msg.sender] = amount;
        totalRevealed += amount;
        emit Revealed(msg.sender, amount);
    }

    /// @notice Returns the bond to a bidder who revealed; sends it to the treasury otherwise.
    function settleBond() external {
        require(block.timestamp >= revealEnd, "SealedAllocation: round open");
        require(commitmentOf[msg.sender] != bytes32(0) && !bondSettled[msg.sender], "SealedAllocation: nothing to settle");
        bondSettled[msg.sender] = true;
        uint256 bond = config.bond;
        bool revealed = hasRevealed[msg.sender];
        emit BondSettled(msg.sender, revealed ? bond : 0, revealed ? 0 : bond);
        (bool ok, ) = (revealed ? msg.sender : config.treasury).call{value: bond}("");
        require(ok, "SealedAllocation: transfer failed");
    }

    /// @notice Token amount a bidder may buy once the round has closed.
    function allocationOf(address bidder) public view returns (uint256) {
        if (block.timestamp < revealEnd || !hasRevealed[bidder]) return 0;
        uint256 bid = revealedOf[bidder];
        return totalRevealed > config.offered ? (bid * config.offered) / totalRevealed : bid;
    }

    // ---- Trade policy: called by OpenFourCore ----

    function evaluate(OpenFourTypes.TradeContext calldata ctx) external view override returns (OpenFourTypes.TradeResult memory) {
        require(fourCore != address(0), "SealedAllocation: not initialized");
        require(ctx.token == boundToken, "SealedAllocation: wrong token");
        if (!ctx.isBuy) return _allowed(type(uint256).max);
        if (ctx.timestamp < revealEnd) return _blocked(abi.encodeWithSelector(SealedRoundOpen.selector, revealEnd));

        uint256 allocation = allocationOf(ctx.trader);
        if (allocation == 0) return _blocked(abi.encodeWithSelector(NoAllocation.selector, ctx.trader));

        address customData = ITokenCustomData(ctx.token).customData();
        if (customData == address(0)) return _blocked(abi.encodeWithSelector(MissingCustomData.selector, ctx.token));
        uint256 purchased = IPurchasedView(customData).totalPurchased(ctx.trader);
        if (purchased >= allocation) return _blocked(abi.encodeWithSelector(AllocationUsed.selector, ctx.trader, purchased, allocation));
        return _allowed(allocation - purchased);
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        ParamDescriptor[] memory p = new ParamDescriptor[](5);
        p[0] = ParamDescriptor("commitSeconds", "uint64", 0, false, "Commit window (seconds)", "3600", "Bidders commit during this window.", "1", "");
        p[1] = ParamDescriptor("revealSeconds", "uint64", 0, false, "Reveal window (seconds)", "3600", "Bidders reveal during this window.", "1", "");
        p[2] = ParamDescriptor("bond", "uint256", 18, false, "Bond per bidder", "0.05", "Same for every bidder. Forfeited if the bid is not revealed.", "", "");
        p[3] = ParamDescriptor("offered", "uint256", 0, false, "Token amount offered (token units)", "", "Shared pro rata among revealed bids.", "1", "");
        p[4] = ParamDescriptor("treasury", "address", 0, false, "Receiver of forfeited bonds", "", "", "", "");
        return ModuleEncodeSchema("trade", 1, p);
    }

    function _allowed(uint256 maxAmount) internal pure returns (OpenFourTypes.TradeResult memory) {
        return OpenFourTypes.TradeResult({allowed: true, minAmount: 0, maxAmount: maxAmount, fees: new OpenFourTypes.FeeTier[](0), revertData: ""});
    }

    function _blocked(bytes memory revertData) internal pure returns (OpenFourTypes.TradeResult memory) {
        return OpenFourTypes.TradeResult({allowed: false, minAmount: 0, maxAmount: 0, fees: new OpenFourTypes.FeeTier[](0), revertData: revertData});
    }
}

/// @title SealedAllocationDraft
/// @notice The first draft of the module, kept to show what Tell catches before submission.
///         It binds the commitment to the bidder but ignores the salt, so the only unknown in
///         the hash is the amount. DO NOT USE.
contract SealedAllocationDraft is SealedAllocationTradeModule {
    function _digest(address bidder, uint256 amount, bytes32) internal pure override returns (bytes32) {
        return keccak256(abi.encode(amount, bidder));
    }
}

/// @dev Test stand-ins for the two reads above. Not part of the protocol.
contract StubCustomData {
    mapping(address => uint256) public totalPurchased;

    function record(address trader, uint256 amount) external {
        totalPurchased[trader] += amount;
    }
}

contract StubToken {
    address public customData;

    constructor(address customData_) {
        customData = customData_;
    }
}
