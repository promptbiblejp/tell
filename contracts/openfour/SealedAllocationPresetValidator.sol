// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IOpenFourPresetValidator} from "./interfaces/IOpenFourPresetValidator.sol";
import {OpenFourTypes} from "./libraries/OpenFourTypes.sol";
import {SealedAllocationData} from "./SealedAllocationData.sol";

/// @title SealedAllocationPresetValidator
/// @notice Checks, before OpenFourCore creates a token, the relations between the sealed round
///         and the rest of the preset that no single module can see from its own `init`.
///
///         - the round cannot offer more than the sale holds, and one bid cannot exceed the offer;
///         - each window lasts between ten minutes and seven days: long enough for a bidder to
///           reveal and to buy, so a creator cannot collect the bonds by closing a window at
///           once, and short enough that public trading opens within twenty-one days of creation;
///         - the Trade module takes no params, so nothing can be smuggled in beside the round;
///         - whatever the base preset's own validator requires still holds, when one is set.
///
/// @dev Stateless apart from two immutables. `baseValidator` lets this preset keep the creation
///      checks of the bonding preset whose Vault, Curve and Migrate modules it reuses.
contract SealedAllocationPresetValidator is IOpenFourPresetValidator {
    error WrongPreset(uint256 presetId, uint256 expected);
    error TradeParamsNotEmpty();
    error RoundParamsMalformed(uint256 length);
    error SaleOutOfRange(uint256 saleAmount, uint256 maxSupply);
    error RaiseAmountZero();
    error OfferedOutOfRange(uint256 offered, uint256 saleAmount);
    error MaxBidOutOfRange(uint256 maxBid, uint256 offered);
    error WindowOutOfRange(uint64 commitSeconds, uint64 revealSeconds, uint64 exclusiveSeconds);
    error BondZero();
    error TreasuryZero();

    uint64 public constant MIN_WINDOW = 10 minutes;
    uint64 public constant MAX_WINDOW = 7 days;
    /// @dev `abi.encode(SealedAllocationData.Config)`: seven static words.
    uint256 private constant ROUND_PARAMS_LENGTH = 7 * 32;

    /// @notice Non-zero means creation must use this preset id.
    uint256 public immutable expectedPresetId;
    /// @notice Non-zero means this validator must also accept the same params.
    address public immutable baseValidator;

    constructor(uint256 expectedPresetId_, address baseValidator_) {
        expectedPresetId = expectedPresetId_;
        baseValidator = baseValidator_;
    }

    function validate(uint256 presetId, OpenFourTypes.TokenInitParams calldata params) external view override {
        if (expectedPresetId != 0 && presetId != expectedPresetId) revert WrongPreset(presetId, expectedPresetId);
        if (params.tradeParams.length != 0) revert TradeParamsNotEmpty();
        if (params.customDataParams.length != ROUND_PARAMS_LENGTH) revert RoundParamsMalformed(params.customDataParams.length);
        if (params.saleAmount == 0 || params.saleAmount > params.maxSupply) revert SaleOutOfRange(params.saleAmount, params.maxSupply);
        if (params.raiseAmount == 0) revert RaiseAmountZero();

        SealedAllocationData.Config memory c = abi.decode(params.customDataParams, (SealedAllocationData.Config));
        if (c.offered == 0 || c.offered > params.saleAmount || c.offered > type(uint128).max) revert OfferedOutOfRange(c.offered, params.saleAmount);
        if (c.maxBid == 0 || c.maxBid > c.offered) revert MaxBidOutOfRange(c.maxBid, c.offered);
        if (!_windowOk(c.commitSeconds) || !_windowOk(c.revealSeconds) || !_windowOk(c.exclusiveSeconds)) {
            revert WindowOutOfRange(c.commitSeconds, c.revealSeconds, c.exclusiveSeconds);
        }
        if (c.bond == 0) revert BondZero();
        if (c.treasury == address(0)) revert TreasuryZero();

        if (baseValidator != address(0)) IOpenFourPresetValidator(baseValidator).validate(presetId, params);
    }

    function _windowOk(uint64 secs) private pure returns (bool) {
        return secs >= MIN_WINDOW && secs <= MAX_WINDOW;
    }
}
