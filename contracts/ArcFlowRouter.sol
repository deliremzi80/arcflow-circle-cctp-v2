// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20Permit} from "./interfaces/IERC20Permit.sol";
import {ITokenMessengerV2} from "./interfaces/ITokenMessengerV2.sol";

/**
 * @title ArcFlowRouter
 * @notice Gasless Multichain USDC Payment & Circle CCTP V2 Treasury Router.
 * @dev Combines:
 *      1. Batch USDC payroll/treasury payouts (`disperseUSDC`).
 *      2. Circle CCTP V2 cross-chain burns (`bridgeUSDC`) with Fast & Standard finality support.
 *      3. Gasless EOA execution via EIP-2612 `permit` + EIP-712 `ArcFlowIntent` signature binding
 *         (`permitAndDisperseUSDC`, `permitAndBridgeUSDC`) so relayers/paymasters are paid in USDC
 *         without custody or parameter-tampering risk.
 */
contract ArcFlowRouter {
    // -------------------------------------------------------------------------
    // Constants & Immutables
    // -------------------------------------------------------------------------

    uint256 public constant MAX_BATCH_SIZE = 200;
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant MAX_RELAYER_FEE_CAP_BPS = 500; // 5.00% hard protocol ceiling
    uint256 private constant SECP256K1_HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    bytes32 public constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 public constant DISPERSE_INTENT_TYPEHASH =
        keccak256(
            "DisperseIntent(address owner,bytes32 payoutsHash,uint256 totalAmount,uint256 relayerFee,uint256 nonce,uint256 deadline)"
        );
    bytes32 public constant BRIDGE_INTENT_TYPEHASH =
        keccak256(
            "BridgeIntent(address owner,uint256 amount,uint256 relayerFee,uint32 destinationDomain,bytes32 mintRecipient,bytes32 destinationCaller,uint256 maxFee,uint32 minFinalityThreshold,uint256 nonce,uint256 deadline)"
        );

    IERC20Permit public immutable usdc;
    ITokenMessengerV2 public immutable tokenMessenger;
    bytes32 public immutable DOMAIN_SEPARATOR;
    uint256 private immutable _cachedChainId;

    // -------------------------------------------------------------------------
    // Storage
    // -------------------------------------------------------------------------

    address public owner;
    address public pendingOwner;
    address public feeCollector;
    uint256 public maxRelayerFeeBps;
    uint256 private _locked = 1;

    mapping(uint32 => bool) public supportedDomains;
    mapping(address => uint256) public nonces;

    // -------------------------------------------------------------------------
    // Structs
    // -------------------------------------------------------------------------

    struct PermitSignature {
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    struct IntentSignature {
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------

    event USDCPayoutDispersed(
        address indexed sender,
        uint256 recipientCount,
        uint256 totalAmount,
        bool gasless
    );

    event CCTPV2BridgeInitiated(
        address indexed sender,
        uint32 indexed destinationDomain,
        bytes32 indexed mintRecipient,
        uint256 amount,
        uint256 maxFee,
        uint32 minFinalityThreshold,
        bool gasless
    );

    event GaslessFeeCollected(
        address indexed payer,
        address indexed collector,
        uint256 relayerFee
    );

    event DomainConfigUpdated(uint32 indexed domain, bool supported);
    event FeeConfigUpdated(address indexed feeCollector, uint256 maxRelayerFeeBps);
    event OwnershipTransferStarted(address indexed currentOwner, address indexed pendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event DustRescued(address indexed token, address indexed to, uint256 amount);

    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------

    error OnlyOwner();
    error ZeroAddress();
    error ZeroAmount();
    error ArrayLengthMismatch();
    error EmptyRecipients();
    error ExceedsMaxBatchSize();
    error UnsupportedDomain(uint32 domain);
    error FeeOnTransferNotSupported();
    error PermitExpired();
    error InvalidIntentSignature();
    error InvalidRelayerFee();
    error InvalidFeeCap();
    error InvalidMaxFee();
    error ReentrancyDetected();
    error TransferFailed();
    error ApprovalFailed();

    // -------------------------------------------------------------------------
    // Modifiers
    // -------------------------------------------------------------------------

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    modifier nonReentrant() {
        if (_locked != 1) revert ReentrancyDetected();
        _locked = 2;
        _;
        _locked = 1;
    }

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    /**
     * @param _usdc Canonical USDC token implementing ERC-20 + EIP-2612 Permit.
     * @param _tokenMessenger Circle CCTP V2 TokenMessengerV2 address on this chain.
     * @param _feeCollector Address receiving gasless USDC reimbursement fees.
     * @param _maxRelayerFeeBps Initial max relayer fee in basis points (<= 500).
     */
    constructor(
        address _usdc,
        address _tokenMessenger,
        address _feeCollector,
        uint256 _maxRelayerFeeBps
    ) {
        if (_usdc == address(0) || _tokenMessenger == address(0) || _feeCollector == address(0)) {
            revert ZeroAddress();
        }
        if (_maxRelayerFeeBps > MAX_RELAYER_FEE_CAP_BPS) revert InvalidFeeCap();

        usdc = IERC20Permit(_usdc);
        tokenMessenger = ITokenMessengerV2(_tokenMessenger);
        owner = msg.sender;
        feeCollector = _feeCollector;
        maxRelayerFeeBps = _maxRelayerFeeBps;

        _cachedChainId = block.chainid;
        DOMAIN_SEPARATOR = _computeDomainSeparator();

        // Enable default Circle CCTP V2 domains:
        // 0: Ethereum, 2: OP Mainnet, 3: Arbitrum, 6: Base, 7: Polygon PoS
        supportedDomains[0] = true;
        supportedDomains[2] = true;
        supportedDomains[3] = true;
        supportedDomains[6] = true;
        supportedDomains[7] = true;

        emit OwnershipTransferred(address(0), msg.sender);
        emit FeeConfigUpdated(_feeCollector, _maxRelayerFeeBps);
    }

    // -------------------------------------------------------------------------
    // Direct Execution (EOA or ERC-4337 Smart Account)
    // -------------------------------------------------------------------------

    /**
     * @notice Batch transfers USDC from `msg.sender` to multiple recipients.
     * @param recipients List of non-zero recipient addresses.
     * @param amounts Corresponding USDC amounts (6 decimals).
     */
    function disperseUSDC(
        address[] calldata recipients,
        uint256[] calldata amounts
    ) external nonReentrant {
        uint256 totalAmount = _validateBatch(recipients, amounts);
        _pullExactUSDC(msg.sender, totalAmount);
        _distributeBatch(recipients, amounts);

        emit USDCPayoutDispersed(msg.sender, recipients.length, totalAmount, false);
    }

    /**
     * @notice Bridges USDC across chains via Circle CCTP V2 `depositForBurn`.
     * @param amount Amount of USDC to burn on source chain.
     * @param destinationDomain Circle CCTP V2 destination domain ID.
     * @param mintRecipient Destination recipient address encoded as bytes32.
     * @param destinationCaller Optional authorized caller on destination (bytes32(0) for open relay).
     * @param maxFee Maximum fast-transfer fee willing to pay on destination in USDC units.
     * @param minFinalityThreshold 1000 for Fast Transfer, 2000 for Standard Finality.
     */
    function bridgeUSDC(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        bytes32 destinationCaller,
        uint256 maxFee,
        uint32 minFinalityThreshold
    ) external nonReentrant {
        _validateBridgeParams(amount, destinationDomain, mintRecipient, maxFee);
        _pullExactUSDC(msg.sender, amount);
        _executeCCTPBurn(amount, destinationDomain, mintRecipient, destinationCaller, maxFee, minFinalityThreshold);

        emit CCTPV2BridgeInitiated(
            msg.sender,
            destinationDomain,
            mintRecipient,
            amount,
            maxFee,
            minFinalityThreshold,
            false
        );
    }

    // -------------------------------------------------------------------------
    // Gasless Relayer Execution (EIP-2612 Permit + EIP-712 Intent)
    // -------------------------------------------------------------------------

    /**
     * @notice Gasless batch USDC payout funded by EIP-2612 `permit` and secured by EIP-712 `DisperseIntent`.
     * @param sender Treasury EOA owner signing both the permit and intent.
     * @param recipients List of non-zero recipient addresses.
     * @param amounts Corresponding USDC amounts.
     * @param relayerFee USDC fee reimbursed to `feeCollector` for sponsoring native gas.
     * @param permitSig EIP-2612 permit deadline and signature.
     * @param intentSig EIP-712 DisperseIntent signature preventing relayer parameter tampering.
     */
    function permitAndDisperseUSDC(
        address sender,
        address[] calldata recipients,
        uint256[] calldata amounts,
        uint256 relayerFee,
        PermitSignature calldata permitSig,
        IntentSignature calldata intentSig
    ) external nonReentrant {
        if (sender == address(0)) revert ZeroAddress();
        if (block.timestamp > permitSig.deadline) revert PermitExpired();

        uint256 totalAmount = _validateBatch(recipients, amounts);
        _validateRelayerFee(totalAmount, relayerFee);

        uint256 currentNonce = nonces[sender];
        bytes32 payoutsHash = keccak256(abi.encode(recipients, amounts));
        bytes32 structHash = keccak256(
            abi.encode(
                DISPERSE_INTENT_TYPEHASH,
                sender,
                payoutsHash,
                totalAmount,
                relayerFee,
                currentNonce,
                permitSig.deadline
            )
        );
        _verifyIntent(sender, structHash, intentSig);
        unchecked {
            nonces[sender] = currentNonce + 1;
        }

        uint256 totalRequired = totalAmount + relayerFee;
        _consumePermitIfNeeded(sender, totalRequired, permitSig);
        _pullExactUSDC(sender, totalRequired);

        if (relayerFee > 0) {
            _safeTransferUSDC(feeCollector, relayerFee);
            emit GaslessFeeCollected(sender, feeCollector, relayerFee);
        }

        _distributeBatch(recipients, amounts);
        emit USDCPayoutDispersed(sender, recipients.length, totalAmount, true);
    }

    /**
     * @notice Gasless Circle CCTP V2 bridge funded by EIP-2612 `permit` and secured by EIP-712 `BridgeIntent`.
     */
    function permitAndBridgeUSDC(
        address sender,
        uint256 amount,
        uint256 relayerFee,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        bytes32 destinationCaller,
        uint256 maxFee,
        uint32 minFinalityThreshold,
        PermitSignature calldata permitSig,
        IntentSignature calldata intentSig
    ) external nonReentrant {
        if (sender == address(0)) revert ZeroAddress();
        if (block.timestamp > permitSig.deadline) revert PermitExpired();

        _validateBridgeParams(amount, destinationDomain, mintRecipient, maxFee);
        _validateRelayerFee(amount, relayerFee);

        uint256 currentNonce = nonces[sender];
        bytes32 structHash = keccak256(
            abi.encode(
                BRIDGE_INTENT_TYPEHASH,
                sender,
                amount,
                relayerFee,
                destinationDomain,
                mintRecipient,
                destinationCaller,
                maxFee,
                minFinalityThreshold,
                currentNonce,
                permitSig.deadline
            )
        );
        _verifyIntent(sender, structHash, intentSig);
        unchecked {
            nonces[sender] = currentNonce + 1;
        }

        uint256 totalRequired = amount + relayerFee;
        _consumePermitIfNeeded(sender, totalRequired, permitSig);
        _pullExactUSDC(sender, totalRequired);

        if (relayerFee > 0) {
            _safeTransferUSDC(feeCollector, relayerFee);
            emit GaslessFeeCollected(sender, feeCollector, relayerFee);
        }

        _executeCCTPBurn(amount, destinationDomain, mintRecipient, destinationCaller, maxFee, minFinalityThreshold);

        emit CCTPV2BridgeInitiated(
            sender,
            destinationDomain,
            mintRecipient,
            amount,
            maxFee,
            minFinalityThreshold,
            true
        );
    }

    // -------------------------------------------------------------------------
    // Admin Configuration
    // -------------------------------------------------------------------------

    function setDomainSupport(uint32 domain, bool supported) external onlyOwner {
        supportedDomains[domain] = supported;
        emit DomainConfigUpdated(domain, supported);
    }

    function setFeeConfig(address _feeCollector, uint256 _maxRelayerFeeBps) external onlyOwner {
        if (_feeCollector == address(0)) revert ZeroAddress();
        if (_maxRelayerFeeBps > MAX_RELAYER_FEE_CAP_BPS) revert InvalidFeeCap();
        feeCollector = _feeCollector;
        maxRelayerFeeBps = _maxRelayerFeeBps;
        emit FeeConfigUpdated(_feeCollector, _maxRelayerFeeBps);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert OnlyOwner();
        emit OwnershipTransferred(owner, pendingOwner);
        owner = pendingOwner;
        pendingOwner = address(0);
    }

    function rescueDust(address token, address to, uint256 amount) external onlyOwner {
        if (token == address(0) || to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        bool ok = IERC20Permit(token).transfer(to, amount);
        if (!ok) revert TransferFailed();
        emit DustRescued(token, to, amount);
    }

    // -------------------------------------------------------------------------
    // View Helpers
    // -------------------------------------------------------------------------

    function domainSeparator() public view returns (bytes32) {
        return block.chainid == _cachedChainId ? DOMAIN_SEPARATOR : _computeDomainSeparator();
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _computeDomainSeparator() private view returns (bytes32) {
        return keccak256(
            abi.encode(
                EIP712_DOMAIN_TYPEHASH,
                keccak256("ArcFlowRouter"),
                keccak256("2"),
                block.chainid,
                address(this)
            )
        );
    }

    function _validateBatch(
        address[] calldata recipients,
        uint256[] calldata amounts
    ) private pure returns (uint256 totalAmount) {
        uint256 len = recipients.length;
        if (len == 0) revert EmptyRecipients();
        if (len != amounts.length) revert ArrayLengthMismatch();
        if (len > MAX_BATCH_SIZE) revert ExceedsMaxBatchSize();

        for (uint256 i = 0; i < len; ) {
            if (recipients[i] == address(0)) revert ZeroAddress();
            uint256 amt = amounts[i];
            if (amt == 0) revert ZeroAmount();
            totalAmount += amt;
            unchecked {
                ++i;
            }
        }
    }

    function _validateBridgeParams(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        uint256 maxFee
    ) private view {
        if (amount == 0) revert ZeroAmount();
        if (mintRecipient == bytes32(0)) revert ZeroAddress();
        if (!supportedDomains[destinationDomain]) revert UnsupportedDomain(destinationDomain);
        if (maxFee >= amount) revert InvalidMaxFee();
    }

    function _validateRelayerFee(uint256 baseAmount, uint256 relayerFee) private view {
        uint256 maxAllowed = (baseAmount * maxRelayerFeeBps) / BPS_DENOMINATOR;
        if (relayerFee > maxAllowed) revert InvalidRelayerFee();
    }

    function _verifyIntent(
        address expectedSigner,
        bytes32 structHash,
        IntentSignature calldata sig
    ) private view {
        if (uint256(sig.s) > SECP256K1_HALF_N || (sig.v != 27 && sig.v != 28)) {
            revert InvalidIntentSignature();
        }
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));
        address recovered = ecrecover(digest, sig.v, sig.r, sig.s);
        if (recovered == address(0) || recovered != expectedSigner) {
            revert InvalidIntentSignature();
        }
    }

    function _consumePermitIfNeeded(
        address sender,
        uint256 totalRequired,
        PermitSignature calldata permitSig
    ) private {
        if (usdc.allowance(sender, address(this)) < totalRequired) {
            // Try/catch prevents EIP-2612 front-running griefing; insufficient allowance reverts on pull.
            try usdc.permit(
                sender,
                address(this),
                totalRequired,
                permitSig.deadline,
                permitSig.v,
                permitSig.r,
                permitSig.s
            ) {} catch {}
        }
    }

    function _pullExactUSDC(address from, uint256 expectedAmount) private {
        uint256 balanceBefore = usdc.balanceOf(address(this));
        bool ok = usdc.transferFrom(from, address(this), expectedAmount);
        if (!ok) revert TransferFailed();
        uint256 received = usdc.balanceOf(address(this)) - balanceBefore;
        if (received != expectedAmount) revert FeeOnTransferNotSupported();
    }

    function _distributeBatch(
        address[] calldata recipients,
        uint256[] calldata amounts
    ) private {
        uint256 len = recipients.length;
        for (uint256 i = 0; i < len; ) {
            _safeTransferUSDC(recipients[i], amounts[i]);
            unchecked {
                ++i;
            }
        }
    }

    function _safeTransferUSDC(address to, uint256 amount) private {
        bool ok = usdc.transfer(to, amount);
        if (!ok) revert TransferFailed();
    }

    function _executeCCTPBurn(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        bytes32 destinationCaller,
        uint256 maxFee,
        uint32 minFinalityThreshold
    ) private {
        if (!usdc.approve(address(tokenMessenger), amount)) revert ApprovalFailed();
        tokenMessenger.depositForBurn(
            amount,
            destinationDomain,
            mintRecipient,
            address(usdc),
            destinationCaller,
            maxFee,
            minFinalityThreshold
        );
        // Zero out residual allowance defensively.
        if (usdc.allowance(address(this), address(tokenMessenger)) != 0) {
            if (!usdc.approve(address(tokenMessenger), 0)) revert ApprovalFailed();
        }
    }
}
