// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IOpenFourTradeModule} from "./interfaces/IOpenFourTradeModule.sol";
import {IOpenFourModuleSchema} from "./interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "./libraries/OpenFourTypes.sol";
import {ISealedRound} from "./SealedAllocationData.sol";

/// @dev `customData()` is on OpenFourToken: the per-token CustomData instance of the preset.
interface ITokenCustomData {
    function customData() external view returns (address);
}

/// @title SealedAllocationTradeModule
/// @notice The trade policy of the Sealed Allocation preset: an OpenFour Trade module.
///
///         It writes nothing. It reads the round book (SealedAllocationData, the preset's
///         CustomData module) and tells OpenFourCore who may buy:
///
///         - while bids are sealed or being revealed: nobody (`SealedRoundOpen`);
///         - during the exclusive window: a revealed bidder, up to what is left of their
///           allocation (`NoAllocation`, `AllocationUsed` otherwise);
///         - afterwards: anyone, without a cap.
///
///         Selling is never restricted. Price comes from the preset's Curve module.
///
/// @dev Follows the OpenFour Trade rules: one token bound in `init`, which runs once and is
///      disabled on the implementation; `evaluate` is view-only, checks the token, and reports
///      an ordinary rejection as `allowed=false` with ABI-encoded `revertData` for Core to
///      bubble; no fees are added, so there is no fee recipient to validate.
///      UNAUDITED. Hackathon prototype.
contract SealedAllocationTradeModule is IOpenFourTradeModule, IOpenFourModuleSchema {
    error SealedRoundOpen(uint256 opensAt);
    error NoAllocation(address trader);
    error AllocationUsed(address trader, uint256 purchased, uint256 allocation);
    error MissingCustomData(address token);

    address public boundToken;
    address public fourCore;

    bytes private _initParams;
    string private _moduleVersion;
    bool private _initialized;

    /// @dev The implementation is never bound to a token. Core initialises one proxy per token.
    constructor() {
        _initialized = true;
    }

    /// @dev Takes no params: the round is configured through `customDataParams`.
    function init(address token, address fourCore_, bytes calldata rawParams, string calldata moduleVersion_) external override {
        require(!_initialized, "SealedTrade: already initialized");
        _initialized = true;
        require(token != address(0) && fourCore_ != address(0), "SealedTrade: zero address");
        require(rawParams.length == 0, "SealedTrade: params not empty");
        boundToken = token;
        fourCore = fourCore_;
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

    function evaluate(OpenFourTypes.TradeContext calldata ctx) external view override returns (OpenFourTypes.TradeResult memory) {
        require(fourCore != address(0), "SealedTrade: not initialized");
        require(ctx.token == boundToken, "SealedTrade: wrong token");
        if (!ctx.isBuy) return _allowed(type(uint256).max);

        address data = ITokenCustomData(ctx.token).customData();
        if (data == address(0)) return _blocked(abi.encodeWithSelector(MissingCustomData.selector, ctx.token));
        ISealedRound round = ISealedRound(data);

        // The question every buy pays for, for the rest of the token's life, is asked first: once
        // the round is public nothing else is read. The round book puts `publicAt` after
        // `revealEnd`, so the order of the two checks does not change the answer.
        if (ctx.timestamp >= round.publicAt()) return _allowed(type(uint256).max);
        uint256 opensAt = round.revealEnd();
        if (ctx.timestamp < opensAt) return _blocked(abi.encodeWithSelector(SealedRoundOpen.selector, opensAt));

        uint256 allocation = round.shareOf(ctx.trader);
        if (allocation == 0) return _blocked(abi.encodeWithSelector(NoAllocation.selector, ctx.trader));
        uint256 used = round.usedOf(ctx.trader);
        if (used >= allocation) return _blocked(abi.encodeWithSelector(AllocationUsed.selector, ctx.trader, used, allocation));
        return _allowed(allocation - used);
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        return ModuleEncodeSchema("trade", 1, new ParamDescriptor[](0));
    }

    function _allowed(uint256 maxAmount) internal pure returns (OpenFourTypes.TradeResult memory) {
        return OpenFourTypes.TradeResult({allowed: true, minAmount: 0, maxAmount: maxAmount, fees: new OpenFourTypes.FeeTier[](0), revertData: ""});
    }

    function _blocked(bytes memory revertData) internal pure returns (OpenFourTypes.TradeResult memory) {
        return OpenFourTypes.TradeResult({allowed: false, minAmount: 0, maxAmount: 0, fees: new OpenFourTypes.FeeTier[](0), revertData: revertData});
    }
}
