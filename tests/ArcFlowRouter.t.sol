// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ArcFlowRouter} from "../contracts/ArcFlowRouter.sol";

/**
 * @notice Minimal mock contracts for Foundry (`forge test`) compatibility without external dependencies.
 */
contract MockUSDC {
    string public name = "USD Coin";
    string public version = "2";
    uint8 public decimals = 6;
    bool public chargeFeeOnTransfer;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => uint256) public nonces;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function setChargeFeeOnTransfer(bool enabled) external {
        chargeFeeOnTransfer = enabled;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        require(balanceOf[msg.sender] >= value, "insufficient");
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        require(balanceOf[from] >= value, "insufficient");
        require(allowance[from][msg.sender] >= value, "allowance");
        allowance[from][msg.sender] -= value;
        balanceOf[from] -= value;
        uint256 received = chargeFeeOnTransfer ? (value * 99) / 100 : value;
        balanceOf[to] += received;
        return true;
    }

    function permit(
        address owner,
        address spender,
        uint256 value,
        uint256 deadline,
        uint8,
        bytes32,
        bytes32
    ) external {
        require(block.timestamp <= deadline, "expired");
        nonces[owner] += 1;
        allowance[owner][spender] = value;
    }

    function DOMAIN_SEPARATOR() external pure returns (bytes32) {
        return keccak256("MOCK_USDC_DOMAIN");
    }
}

contract MockTokenMessengerV2 {
    uint256 public lastAmount;
    uint32 public lastDomain;
    bytes32 public lastMintRecipient;
    uint256 public lastMaxFee;
    uint32 public lastMinFinality;

    function depositForBurn(
        uint256 amount,
        uint32 destinationDomain,
        bytes32 mintRecipient,
        address burnToken,
        bytes32,
        uint256 maxFee,
        uint32 minFinalityThreshold
    ) external {
        MockUSDC(burnToken).transferFrom(msg.sender, address(this), amount);
        lastAmount = amount;
        lastDomain = destinationDomain;
        lastMintRecipient = mintRecipient;
        lastMaxFee = maxFee;
        lastMinFinality = minFinalityThreshold;
    }
}

contract ArcFlowRouterTest {
    MockUSDC internal usdc;
    MockTokenMessengerV2 internal messenger;
    ArcFlowRouter internal router;

    address internal collector = address(0xFEE1);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function setUp() public {
        usdc = new MockUSDC();
        messenger = new MockTokenMessengerV2();
        router = new ArcFlowRouter(address(usdc), address(messenger), collector, 100);
        usdc.mint(address(this), 10_000_000_000);
        usdc.approve(address(router), type(uint256).max);
    }

    function testDisperseUSDC() public {
        address[] memory recipients = new address[](2);
        recipients[0] = alice;
        recipients[1] = bob;

        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 250_000_000;
        amounts[1] = 750_000_000;

        router.disperseUSDC(recipients, amounts);
        assert(usdc.balanceOf(alice) == 250_000_000);
        assert(usdc.balanceOf(bob) == 750_000_000);
    }

    function testBridgeUSDC() public {
        bytes32 mintRec = bytes32(uint256(uint160(alice)));
        router.bridgeUSDC(500_000_000, 6, mintRec, bytes32(0), 50_000, 1000);
        assert(messenger.lastAmount() == 500_000_000);
        assert(messenger.lastDomain() == 6);
        assert(messenger.lastMinFinality() == 1000);
    }

    function testRevertOnFeeOnTransfer() public {
        usdc.setChargeFeeOnTransfer(true);
        address[] memory recipients = new address[](1);
        recipients[0] = alice;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 100_000_000;

        try router.disperseUSDC(recipients, amounts) {
            revert("Expected FeeOnTransferNotSupported");
        } catch {}
    }
}
