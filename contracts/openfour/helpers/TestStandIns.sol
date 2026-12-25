// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IOpenFourPresetValidator} from "../interfaces/IOpenFourPresetValidator.sol";
import {OpenFourTypes} from "../libraries/OpenFourTypes.sol";

/// @dev Stand-ins for the local unit tests only. Not part of the protocol or of the preset.
///      Under the real OpenFourCore (see openfour/) none of these is used.

/// @dev The one read the Trade module needs from an OpenFourToken.
contract StubToken {
    address public customData;

    constructor(address customData_) {
        customData = customData_;
    }
}

/// @dev A base validator that refuses everything, to show the chain of validators is followed.
contract RefusingValidator is IOpenFourPresetValidator {
    error BaseRefused(uint256 presetId);

    function validate(uint256 presetId, OpenFourTypes.TokenInitParams calldata) external pure override {
        revert BaseRefused(presetId);
    }
}

/// @dev A treasury and a bidder that cannot receive native coin.
contract RejectsCoin {
    function callWith(address target, bytes calldata data) external payable returns (bytes memory) {
        (bool ok, bytes memory out) = target.call{value: msg.value}(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(out, 0x20), mload(out))
            }
        }
        return out;
    }
}
