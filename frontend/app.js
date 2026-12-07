const state = {
  chains: [],
  finalityMode: "fast",
  lastPayload: null,
  inspectorView: "calldata",
  payouts: [
    { label: "Core Dev", address: "0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199", amountUsdc: "2250" },
    { label: "Security Audit", address: "0xdD2FD4581271e230360230F9337D5c0430Bf44C0", amountUsdc: "1250" },
    { label: "Design Lead", address: "0xbDA5747bFD65F08deb54cb465eB87D40e51B197E", amountUsdc: "750" },
  ],
};

const els = {
  healthPill: document.getElementById("healthPill"),
  healthText: document.getElementById("healthText"),
  themeToggle: document.getElementById("themeToggle"),
  themeIcon: document.getElementById("themeIcon"),
  themeLabel: document.getElementById("themeLabel"),
  metricChains: document.getElementById("metricChains"),
  metricRelayCount: document.getElementById("metricRelayCount"),
  sourceChain: document.getElementById("sourceChain"),
  destChain: document.getElementById("destChain"),
  sourceDomainMeta: document.getElementById("sourceDomainMeta"),
  destDomainMeta: document.getElementById("destDomainMeta"),
  swapChainsBtn: document.getElementById("swapChainsBtn"),
  bridgeAmount: document.getElementById("bridgeAmount"),
  bridgeSender: document.getElementById("bridgeSender"),
  bridgeRecipient: document.getElementById("bridgeRecipient"),
  finalityMeta: document.getElementById("finalityMeta"),
  gaslessToggle: document.getElementById("gaslessToggle"),
  gaslessStatusBadge: document.getElementById("gaslessStatusBadge"),
  quoteRouteLabel: document.getElementById("quoteRouteLabel"),
  qBurnAmount: document.getElementById("qBurnAmount"),
  qEta: document.getElementById("qEta"),
  qCctpFee: document.getElementById("qCctpFee"),
  qGasFee: document.getElementById("qGasFee"),
  qGasSaved: document.getElementById("qGasSaved"),
  qReceive: document.getElementById("qReceive"),
  buildBridgeBtn: document.getElementById("buildBridgeBtn"),
  simulateBridgeBtn: document.getElementById("simulateBridgeBtn"),
  batchChain: document.getElementById("batchChain"),
  batchSender: document.getElementById("batchSender"),
  batchCount: document.getElementById("batchCount"),
  recipientList: document.getElementById("recipientList"),
  addRecipientBtn: document.getElementById("addRecipientBtn"),
  loadSampleBatchBtn: document.getElementById("loadSampleBatchBtn"),
  batchGaslessToggle: document.getElementById("batchGaslessToggle"),
  batchGaslessBadge: document.getElementById("batchGaslessBadge"),
  bTotalUsdc: document.getElementById("bTotalUsdc"),
  bFeeUsdc: document.getElementById("bFeeUsdc"),
  bDebitUsdc: document.getElementById("bDebitUsdc"),
  buildBatchBtn: document.getElementById("buildBatchBtn"),
  simulateBatchBtn: document.getElementById("simulateBatchBtn"),
  actionBanner: document.getElementById("actionBanner"),
  pipelineStateBadge: document.getElementById("pipelineStateBadge"),
  pipelineSteps: document.getElementById("pipelineSteps"),
  inspectorOutput: document.getElementById("inspectorOutput"),
  receiptList: document.getElementById("receiptList"),
  refreshHistoryBtn: document.getElementById("refreshHistoryBtn"),
};

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function showBanner(message, type = "ok") {
  els.actionBanner.hidden = false;
  els.actionBanner.className = `status-banner ${type}`;
  els.actionBanner.textContent = message;
}

function clearBanner() {
  els.actionBanner.hidden = true;
}

function getChain(key) {
  return state.chains.find((c) => c.key === key);
}

function updateChainSelects() {
  const opts = state.chains
    .map((c) => `<option value="${c.key}">${c.name} (Domain ${c.cctpDomain})</option>`)
    .join("");
  els.sourceChain.innerHTML = opts;
  els.destChain.innerHTML = opts;
  els.batchChain.innerHTML = opts;

  els.sourceChain.value = "base";
  els.destChain.value = "arbitrum";
  els.batchChain.value = "base";
  updateChainMeta();
  updateBatchSummary();
}

function updateChainMeta() {
  const src = getChain(els.sourceChain.value);
  const dst = getChain(els.destChain.value);
  if (src) {
    els.sourceDomainMeta.textContent = `Domain ${src.cctpDomain} · Chain ID ${src.chainId}`;
  }
  if (dst) {
    els.destDomainMeta.textContent = `Domain ${dst.cctpDomain} · Chain ID ${dst.chainId}`;
  }
}

async function refreshQuote() {
  clearBanner();
  const gasless = els.gaslessToggle.checked;
  els.gaslessStatusBadge.textContent = gasless ? "ACTIVE" : "DISABLED";
  els.gaslessStatusBadge.className = gasless ? "badge badge-success" : "badge badge-outline";

  if (els.sourceChain.value === els.destChain.value) {
    showBanner("Select different source and destination chains for CCTP V2 bridging.", "error");
    return;
  }

  try {
    const quote = await apiJson("/api/quote-cctp", {
      method: "POST",
      body: JSON.stringify({
        sourceChain: els.sourceChain.value,
        destChain: els.destChain.value,
        amountUsdc: els.bridgeAmount.value || "100",
        finalityMode: state.finalityMode,
        gasless,
      }),
    });

    els.quoteRouteLabel.textContent = `${quote.source.name} (${quote.source.cctpDomain}) → ${quote.destination.name} (${quote.destination.cctpDomain})`;
    els.qBurnAmount.textContent = `${Number(quote.amounts.bridgeAmountUsdc).toLocaleString()} USDC`;
    els.qEta.textContent = quote.attestationEtaSeconds >= 60
      ? `${Math.round(quote.attestationEtaSeconds / 60)}m`
      : `${quote.attestationEtaSeconds}s`;
    els.qCctpFee.textContent = `${quote.amounts.cctpMaxFeeUsdc} USDC`;
    els.qGasFee.textContent = `${quote.amounts.gaslessRelayerFeeUsdc} USDC`;
    els.qGasSaved.textContent = gasless
      ? `$${quote.amounts.nativeGasSavedUsd.toFixed(2)} ${getChain(quote.source.key)?.nativeSymbol || "ETH"}`
      : "0 (user pays native)";
    els.qReceive.textContent = `${Number(quote.amounts.estimatedReceiveUsdc).toLocaleString()} USDC`;
  } catch (err) {
    showBanner(err.message, "error");
  }
}

function renderInspector() {
  if (!state.lastPayload) return;
  const view = state.inspectorView;
  let content = state.lastPayload;
  if (view === "calldata") {
    content = state.lastPayload.tx || state.lastPayload;
  } else if (view === "permit") {
    content = state.lastPayload.permitTypedData || {
      info: "Gasless mode disabled — standard ERC-20 approve() + router execution.",
    };
  } else if (view === "cctp") {
    content = {
      cctpParams: state.lastPayload.cctpParams || null,
      paymaster: state.lastPayload.paymaster || null,
      quote: state.lastPayload.quote || state.lastPayload.summary || null,
    };
  }
  els.inspectorOutput.textContent = JSON.stringify(content, null, 2);
}

function setPipelineProgress(stepDoneCount, label) {
  els.pipelineStateBadge.textContent = label;
  els.pipelineSteps.querySelectorAll(".pipe-step").forEach((node) => {
    const stepNum = Number(node.dataset.step);
    node.classList.remove("active", "done");
    if (stepNum <= stepDoneCount) node.classList.add("done");
    else if (stepNum === stepDoneCount + 1) node.classList.add("active");
  });
}

async function handleBuildBridge() {
  clearBanner();
  try {
    const built = await apiJson("/api/build-cctp-tx", {
      method: "POST",
      body: JSON.stringify({
        sourceChain: els.sourceChain.value,
        destChain: els.destChain.value,
        sender: els.bridgeSender.value.trim(),
        recipient: els.bridgeRecipient.value.trim(),
        amountUsdc: els.bridgeAmount.value.trim(),
        finalityMode: state.finalityMode,
        gasless: els.gaslessToggle.checked,
      }),
    });
    state.lastPayload = built;
    renderInspector();
    setPipelineProgress(1, "PERMIT READY");
    showBanner("Built CCTP V2 calldata and EIP-2612 Permit typed data.", "ok");
  } catch (err) {
    showBanner(err.message, "error");
  }
}

async function handleSimulateBridge() {
  clearBanner();
  setPipelineProgress(1, "RELAYING...");
  try {
    const res = await apiJson("/api/simulate-gasless-relay", {
      method: "POST",
      body: JSON.stringify({
        mode: "cctp",
        sourceChain: els.sourceChain.value,
        destChain: els.destChain.value,
        sender: els.bridgeSender.value.trim(),
        recipient: els.bridgeRecipient.value.trim(),
        amountUsdc: els.bridgeAmount.value.trim(),
        finalityMode: state.finalityMode,
        gasless: els.gaslessToggle.checked,
      }),
    });
    state.lastPayload = res.built;
    renderInspector();
    setPipelineProgress(3, "ATTESTED");
    showBanner(
      `Simulated ${res.receipt.gasless ? "gasless " : ""}CCTP V2 burn on ${res.receipt.sourceChainName} -> ${res.receipt.destChainName} (${res.receipt.sourceTxHash.slice(0, 14)}...).`,
      "ok"
    );
    await refreshHistory();
  } catch (err) {
    setPipelineProgress(0, "ERROR");
    showBanner(err.message, "error");
  }
}

function renderRecipients() {
  els.batchCount.textContent = String(state.payouts.length);
  els.recipientList.innerHTML = state.payouts
    .map(
      (row, idx) => `
      <div class="recipient-row" data-idx="${idx}">
        <input type="text" class="rec-label" value="${escapeHtml(row.label || "")}" placeholder="Label" />
        <input type="text" class="rec-addr" value="${escapeHtml(row.address)}" placeholder="0xRecipient..." spellcheck="false" />
        <input type="text" class="rec-amt" value="${escapeHtml(row.amountUsdc)}" placeholder="100" inputmode="decimal" />
        <button type="button" class="remove-btn" data-remove="${idx}" title="Remove row">✕</button>
      </div>
    `
    )
    .join("");
  updateBatchSummary();
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function updateBatchSummary() {
  let total = 0;
  for (const row of state.payouts) {
    const val = Number(row.amountUsdc);
    if (Number.isFinite(val) && val > 0) total += val;
  }
  const chain = getChain(els.batchChain.value);
  const gasless = els.batchGaslessToggle.checked;
  const fee = gasless && chain ? chain.usdcGasSponsorshipFee : 0;

  els.batchGaslessBadge.textContent = gasless ? "ACTIVE" : "DISABLED";
  els.batchGaslessBadge.className = gasless ? "badge badge-success" : "badge badge-outline";
  els.bTotalUsdc.textContent = `${total.toLocaleString(undefined, { maximumFractionDigits: 6 })} USDC`;
  els.bFeeUsdc.textContent = `${fee.toFixed(2)} USDC`;
  els.bDebitUsdc.textContent = `${(total + fee).toLocaleString(undefined, { maximumFractionDigits: 6 })} USDC`;
}

async function handleBuildBatch() {
  clearBanner();
  try {
    const built = await apiJson("/api/build-batch-tx", {
      method: "POST",
      body: JSON.stringify({
        chain: els.batchChain.value,
        sender: els.batchSender.value.trim(),
        payouts: state.payouts,
        gasless: els.batchGaslessToggle.checked,
      }),
    });
    state.lastPayload = built;
    renderInspector();
    setPipelineProgress(1, "BATCH READY");
    showBanner(
      `Built batch calldata for ${built.summary.recipientCount} recipients totaling ${built.summary.totalPayoutUsdc} USDC.`,
      "ok"
    );
  } catch (err) {
    showBanner(err.message, "error");
  }
}

async function handleSimulateBatch() {
  clearBanner();
  setPipelineProgress(1, "RELAYING...");
  try {
    const res = await apiJson("/api/simulate-gasless-relay", {
      method: "POST",
      body: JSON.stringify({
        mode: "batch",
        sourceChain: els.batchChain.value,
        sender: els.batchSender.value.trim(),
        payouts: state.payouts,
        gasless: els.batchGaslessToggle.checked,
      }),
    });
    state.lastPayload = res.built;
    renderInspector();
    setPipelineProgress(3, "CONFIRMED");
    showBanner(
      `Simulated ${res.receipt.gasless ? "gasless " : ""}batch payout of ${res.receipt.amountUsdc} USDC to ${res.receipt.recipientCount} recipients.`,
      "ok"
    );
    await refreshHistory();
  } catch (err) {
    setPipelineProgress(0, "ERROR");
    showBanner(err.message, "error");
  }
}

async function refreshHistory() {
  try {
    const data = await apiJson("/api/history");
    els.metricRelayCount.textContent = String(data.count);
    els.receiptList.innerHTML = data.receipts
      .map((r) => {
        const title =
          r.type === "batch_payout"
            ? `Batch Payroll · ${r.sourceChainName} (${r.recipientCount} recipients)`
            : `CCTP V2 · ${r.sourceChainName} (${r.sourceDomain}) → ${r.destChainName} (${r.destDomain})`;
        const statusCls = r.status === "minted" || r.status === "confirmed" || r.status === "attestation_complete"
          ? "badge-success"
          : "badge-accent";
        return `
          <article class="receipt-card">
            <div class="receipt-top">
              <span>${escapeHtml(title)}</span>
              <span class="badge ${statusCls}">${escapeHtml(r.status)}</span>
            </div>
            <div class="receipt-meta">
              <span>${escapeHtml(r.amountUsdc)} USDC</span>
              <span>Gas Fee: ${escapeHtml(r.relayerFeeUsdc)} USDC</span>
              <span>${r.gasless ? "Gasless Paymaster" : "EOA Gas"}</span>
            </div>
            <div class="receipt-meta">
              <span>Tx: ${escapeHtml((r.sourceTxHash || "").slice(0, 20))}...</span>
              ${r.irisEndpoint ? `<span>Iris V2 Ready</span>` : ""}
            </div>
          </article>
        `;
      })
      .join("");
  } catch (err) {
    els.receiptList.innerHTML = `<p class="muted">Failed to load receipts: ${escapeHtml(err.message)}</p>`;
  }
}

function bindEvents() {
  els.themeToggle.addEventListener("click", () => {
    const root = document.documentElement;
    const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    els.themeIcon.textContent = next === "dark" ? "☀️" : "🌙";
    els.themeLabel.textContent = next === "dark" ? "Light" : "Dark";
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
      clearBanner();
    });
  });

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.finalityMode = btn.dataset.finality;
      els.finalityMeta.textContent =
        state.finalityMode === "fast"
          ? "minFinalityThreshold: 1000 (CCTP V2 Fast Transfer)"
          : "minFinalityThreshold: 2000 (CCTP V2 Standard Finality)";
      refreshQuote();
    });
  });

  document.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      els.bridgeAmount.value = chip.dataset.amount;
      refreshQuote();
    });
  });

  els.sourceChain.addEventListener("change", () => {
    updateChainMeta();
    refreshQuote();
  });
  els.destChain.addEventListener("change", () => {
    updateChainMeta();
    refreshQuote();
  });
  els.swapChainsBtn.addEventListener("click", () => {
    const tmp = els.sourceChain.value;
    els.sourceChain.value = els.destChain.value;
    els.destChain.value = tmp;
    updateChainMeta();
    refreshQuote();
  });

  els.bridgeAmount.addEventListener("input", () => refreshQuote());
  els.gaslessToggle.addEventListener("change", () => refreshQuote());
  els.buildBridgeBtn.addEventListener("click", handleBuildBridge);
  els.simulateBridgeBtn.addEventListener("click", handleSimulateBridge);

  els.batchChain.addEventListener("change", updateBatchSummary);
  els.batchGaslessToggle.addEventListener("change", updateBatchSummary);
  els.recipientList.addEventListener("input", (e) => {
    const rowEl = e.target.closest(".recipient-row");
    if (!rowEl) return;
    const idx = Number(rowEl.dataset.idx);
    if (e.target.classList.contains("rec-label")) state.payouts[idx].label = e.target.value;
    if (e.target.classList.contains("rec-addr")) state.payouts[idx].address = e.target.value;
    if (e.target.classList.contains("rec-amt")) {
      state.payouts[idx].amountUsdc = e.target.value;
      updateBatchSummary();
    }
  });
  els.recipientList.addEventListener("click", (e) => {
    const idxStr = e.target.dataset.remove;
    if (idxStr === undefined) return;
    if (state.payouts.length <= 1) return;
    state.payouts.splice(Number(idxStr), 1);
    renderRecipients();
  });
  els.addRecipientBtn.addEventListener("click", () => {
    state.payouts.push({
      label: `Contributor #${state.payouts.length + 1}`,
      address: "0x2546BcD3c84621e976D8185a91A922aE77ECEc30",
      amountUsdc: "500",
    });
    renderRecipients();
  });
  els.loadSampleBatchBtn.addEventListener("click", () => {
    state.payouts = [
      { label: "Core Dev", address: "0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199", amountUsdc: "2250" },
      { label: "Security Audit", address: "0xdD2FD4581271e230360230F9337D5c0430Bf44C0", amountUsdc: "1250" },
      { label: "Design Lead", address: "0xbDA5747bFD65F08deb54cb465eB87D40e51B197E", amountUsdc: "750" },
    ];
    renderRecipients();
  });
  els.buildBatchBtn.addEventListener("click", handleBuildBatch);
  els.simulateBatchBtn.addEventListener("click", handleSimulateBatch);

  document.querySelectorAll(".mini-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".mini-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      state.inspectorView = tab.dataset.view;
      renderInspector();
    });
  });

  els.refreshHistoryBtn.addEventListener("click", refreshHistory);
}

async function init() {
  bindEvents();
  renderRecipients();

  try {
    const [health, chainsPayload] = await Promise.all([
      apiJson("/api/health"),
      apiJson("/api/chains"),
    ]);

    els.healthPill.classList.add("ok");
    els.healthText.textContent = `API Online · ${health.node}`;
    state.chains = chainsPayload.chains;
    els.metricChains.textContent = `${state.chains.length} Chains`;

    updateChainSelects();
    await Promise.all([refreshQuote(), refreshHistory()]);
  } catch (err) {
    els.healthText.textContent = `API Error: ${err.message}`;
  }
}

init();
