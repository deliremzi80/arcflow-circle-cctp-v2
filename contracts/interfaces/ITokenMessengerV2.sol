// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title ITokenMessengerV2
 * @notice Circle CCTP V2 TokenMessenger interface supporting Fast & Standard finality transfers.
 */
interface ITokenMessengerV2 {
    /**
     * @notice Deposits and burns tokens from sender to be minted on the destination domain.
     * @param amount Amount of tokens to burn.
     * @param destinationDomain CCTP destination domain identifier (e.g., 0=ETH, 2=OP, 3=ARB, 6=BASE, 7=MATIC).
     * @param mintRecipient Address of mint recipient on destination domain (bytes32 left-padded).
     * @param burnToken Address of token to burn on source domain (USDC).
     * @param destinationCaller Authorized caller on destination domain (bytes32(0) for permissionless relay).
     * @param maxFee Maximum fee willing to pay on destination domain in burnToken units.
     * @param minFinalityThreshold Minimum finality threshold (1000 = Fast Transfer, 2000 = Standard Finality).
     */
    function depositForBurn(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        address burnToken,
        bytes32 destinationCaller,
        uint256 maxFee,
        uint32 minFinalityThreshold
    ) external;
}
