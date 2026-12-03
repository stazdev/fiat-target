"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Activity, ArrowDownLeft, ArrowUpRight, Bell, Check, ChevronDown, CircleHelp, Crosshair, FlaskConical, LayoutGrid, Plus, Radio, Send, Settings, Wallet, Waves } from "lucide-react";
import gsap from "gsap";
import { getWallets } from "@wallet-standard/app";
import { demoHistory, demoMarket, demoTargets } from "../lib/demo";
import { amountUnits, CURRENCY_LIST, currencies, freshPrice, meetsTarget, money, TOKEN_LIST, tokens,
  type Currency, type Market, type Quote, type Target, type TargetInput, type Token } from "../lib/market";
import { Chart } from "./chart";
import { Modal, Movement, TargetCard, TokenMark } from "./ui";
import { availableWallets, connectWallet, signMessage, signTransaction } from "./wallet";

type Section = "Overview" | "Targets" | "Activity" | "Settings";
type Filter = "All targets" | "Watching" | "Hit";
type Dialog = "create" | "wallet" | "alerts" | "detail" | "swap" | "help";
type Session = { wallet: string | null; telegram: boolean; ready: boolean };
const nav = [{ label: "Overview", icon: LayoutGrid }, { label: "Targets", icon: Crosshair }, { label: "Activity", icon: Activity }, { label: "Settings", icon: Settings }] as const;
const inactive: Session = { wallet: null, telegram: false, ready: false };
const filters: Filter[] = ["All targets", "Watching", "Hit"];
const demoKey = "fiat-targets:demo:v1";
const currencyKey = "fiat-targets:currency:v1";
const waitingMarket: Market = { mode: "live", prices: {}, rates: {}, ratesAt: 0 };

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/${path}`, body === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not complete the request.");
  return data;
}
const pct = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
const errorText = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";

export function Dashboard({ executeId }: { executeId?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<Section>("Overview");
  const [currency, setCurrency] = useState<Currency>("EUR");
  const [token, setToken] = useState<Token>("SOL");
  const [days, setDays] = useState(1);
  const [filter, setFilter] = useState<Filter>("All targets");
  const [market, setMarket] = useState<Market>(demoMarket);
  const [session, setSession] = useState<Session>(inactive);
  const [demo, setDemo] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [localTargets, setLocalTargets] = useState(demoTargets);
  const [liveTargets, setLiveTargets] = useState<Target[]>([]);
  const [history, setHistory] = useState<[number, number][]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [activeId, setActiveId] = useState<string | null>(executeId ?? null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [receipt, setReceipt] = useState<{ signature: string | null; received: string } | null>(null);
  const [wallets, setWallets] = useState<ReturnType<typeof availableWallets>>([]);
  const [telegramUrl, setTelegramUrl] = useState("");
  const [marketError, setMarketError] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const walletId = session.wallet;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(demoKey);
      const unit = localStorage.getItem(currencyKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setLocalTargets(parsed);
      }
      if (CURRENCY_LIST.includes(unit as Currency)) setCurrency(unit as Currency);
    } catch { /* storage may be unavailable */ }
    setLoaded(true);
    const motion = gsap.matchMedia(root);
    motion.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.fromTo(".enter", { opacity: 0, y: 11 }, { opacity: 1, y: 0, duration: 0.55, stagger: 0.065, ease: "power2.out" });
    });
    const update = () => setWallets(availableWallets());
    update();
    const offRegister = getWallets().on("register", update);
    const offUnregister = getWallets().on("unregister", update);
    return () => { motion.revert(); offRegister(); offUnregister(); };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(demoKey, JSON.stringify(localTargets));
      localStorage.setItem(currencyKey, currency);
    } catch { /* demo remains available in memory */ }
  }, [loaded, localTargets, currency]);

  const refreshSession = useCallback(async () => {
    const data = await api<Session>("session");
    setSession(data);
    return data;
  }, []);

  useEffect(() => {
    let current = true;
    void refreshSession().then(data => {
      if (!current) return;
      if (data.wallet) setDemo(false);
      if (executeId) setDialog(data.wallet ? "detail" : "wallet");
    }).catch(() => { if (current && executeId) setDialog("wallet"); });
    return () => { current = false; };
  }, [executeId, refreshSession]);

  useEffect(() => {
    let current = true;
    const poll = () => {
      void api<Market>("market").then(data => {
        if (current) { setMarket(data); setMarketError(false); }
      }).catch(() => { if (current) setMarketError(true); });
      if (walletId) {
        void api<Target[]>("targets").then(data => { if (current) setLiveTargets(data); }).catch(() => {});
        void refreshSession().catch(() => {});
      }
    };
    poll();
    const timer = setInterval(poll, 12_000);
    return () => { current = false; clearInterval(timer); };
  }, [walletId, refreshSession]);

  const activeMarket = demo ? demoMarket : market.mode === "live" ? market : waitingMarket;
  const targets = demo ? localTargets : liveTargets;
  const active = targets.find(target => target.id === activeId);
  const rate = activeMarket.rates[currency];
  const spot = activeMarket.prices[token]?.usd;
  const current = rate && spot ? rate * spot : undefined;
  const delayed = !demo && (marketError || market.mode !== "live" || !freshPrice(market, token, currency));
  const watching = targets.filter(target => target.status === "armed").length;
  const hit = targets.filter(target => target.status === "hit" || target.status === "done").length;

  useEffect(() => {
    if (demo || market.mode !== "live") return;
    let current = true;
    void api<[number, number][]>(`history?token=${token}&currency=${currency}&days=${days}`)
      .then(points => { if (current) setHistory(points); })
      .catch(() => { if (current) setHistory([]); });
    return () => { current = false; };
  }, [demo, market.mode, token, currency, days]);

  const points = useMemo(() => demo && current ? demoHistory(token, days, current) : history, [demo, current, token, days, history]);
  const visible = targets.filter(target => filter === "All targets" || (filter === "Watching" && target.status === "armed") ||
    (filter === "Hit" && (target.status === "hit" || target.status === "done")));
  const liveChange = points.length >= 2 ? (points.at(-1)![1] / points[0][1] - 1) * 100 : undefined;

  function open(which: Dialog, id?: string) {
    setError("");
    setConfirmDelete(false);
    if (id) setActiveId(id);
    setDialog(which);
  }
  function close() {
    if (busy) return;
    setDialog(null);
    setError("");
    setQuote(null);
    setReceipt(null);
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  function notify(message: string) {
    setNotice(message);
  }
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  function chooseSection(next: Section) {
    setSection(next);
    setFilter("All targets");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function create(input: TargetInput) {
    await run(async () => {
      if (demo) {
        setLocalTargets(previous => [{
          ...input, id: crypto.randomUUID(), status: "armed", createdAt: new Date().toISOString(),
          baseUsd: demoMarket.prices[input.token]!.usd, baseRate: demoMarket.rates[input.currency]!,
        }, ...previous]);
      } else {
        const target = await api<Target>("targets", input);
        setLiveTargets(previous => [target, ...previous]);
      }
      setDialog(null);
      setFilter("All targets");
      if (section === "Activity" || section === "Settings") setSection("Targets");
      notify("Target created");
    });
  }

  function testAlert() {
    const candidate = localTargets.find(target => target.status === "armed");
    const base = demoMarket.prices.SOL!.usd;
    const rate = demoMarket.rates[currency]!;
    const simulated: Target = candidate ?? { id: crypto.randomUUID(), token: "SOL", direction: "sell", amount: "1",
      currency, threshold: Number((base * rate * 1.01).toPrecision(8)), status: "armed", baseUsd: base, baseRate: rate, createdAt: new Date().toISOString() };
    const updated: Target = { ...simulated, status: "hit", hitPrice: simulated.threshold * (simulated.direction === "sell" ? 1.002 : 0.998) };
    setLocalTargets(previous => candidate ? previous.map(t => t.id === updated.id ? updated : t) : [updated, ...previous]);
    open("detail", updated.id);
    notify(`Demo alert · ${updated.token} hit ${money(updated.hitPrice, updated.currency)}`);
  }

  async function changeTarget(target: Target, operation: "cancel" | "rearm") {
    await run(async () => {
      const next: Target = demo ? { ...target, status: operation === "cancel" ? "cancelled" : "armed", hitPrice: undefined } :
        await api<Target>(`targets/${target.id}/${operation}`, {});
      (demo ? setLocalTargets : setLiveTargets)(previous => previous.map(t => t.id === target.id ? next : t));
      notify(operation === "cancel" ? "Target paused" : "Target is watching again");
    });
  }

  async function review(target: Target) {
    setReceipt(null);
    setQuote(null);
    open("swap", target.id);
    if (!demo && target.status === "hit") await run(async () => setQuote(await api<Quote>(`targets/${target.id}/quote`, {})));
  }

  async function swap(target: Target) {
    await run(async () => {
      if (demo) {
        const price = target.hitPrice ?? target.threshold;
        const usd = price / demoMarket.rates[target.currency]!;
        const received = target.direction === "sell" ? Number(target.amount) * usd : Number(target.amount) / usd;
        const formatted = received.toLocaleString("en", { maximumFractionDigits: 6 });
        setLocalTargets(previous => previous.map(t => t.id === target.id ? { ...t, status: "done", received: formatted } : t));
        setReceipt({ signature: null, received: formatted });
        return;
      }
      if (!quote) return;
      let selected: { wallet: (typeof wallets)[number]; account: Awaited<ReturnType<typeof connectWallet>> } | undefined;
      for (const wallet of availableWallets()) {
        const account = wallet.accounts.find(account => account.address === walletId);
        if (account) { selected = { wallet, account }; break; }
      }
      if (!selected) throw new Error("Open the wallet you signed in with, reconnect, then request a fresh quote.");
      const signedTransaction = await signTransaction(selected.wallet, selected.account, quote.transaction);
      const result = await api<{ signature: string; received: string }>(`targets/${target.id}/execute`, { requestId: quote.requestId, signedTransaction });
      setReceipt(result);
      setLiveTargets(previous => previous.map(t => t.id === target.id ? { ...t, status: "done", ...result } : t));
    });
  }

  function changeChart(nextToken: Token, nextCurrency: Currency, nextDays: number) {
    if (nextToken === token && nextCurrency === currency && nextDays === days) return;
    setHistory([]);
    setToken(nextToken);
    setCurrency(nextCurrency);
    setDays(nextDays);
  }

  return <div className="shell" ref={root}>
    <aside className="sidebar">
      <a href="/" className="brand" aria-label="Fiat Targets home"><span className="brand-mark"><Crosshair size={24} strokeWidth={1.9} /></span><span>fiat<span className="brand-light">targets</span></span></a>
      <nav aria-label="Workspace">
        {nav.map(({ label, icon: Icon }) => <button key={label} aria-current={section === label ? "page" : undefined}
          className={section === label ? "nav-active" : ""} onClick={() => chooseSection(label)}><Icon size={19} strokeWidth={1.8} /><span>{label}</span></button>)}
      </nav>
      <div className="sidebar-bottom">
        <button className="help-btn" onClick={() => open("help")}><CircleHelp size={18} /> <span>How it works</span></button>
        <div className="network"><span className="network-icon"><Waves size={17} /></span><span>Solana<small>Mainnet</small></span></div>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <span className="breadcrumb">Workspace <span>/</span> <strong>{section}</strong></span>
        <div className="header-actions">
          <label className="currency-select"><span aria-hidden="true">{money(0, currency).replace(/[\d.,\s]/g, "")}</span><select aria-label="Display currency" value={currency}
            onChange={event => changeChart(token, event.target.value as Currency, days)}>
            {CURRENCY_LIST.map(unit => <option key={unit} value={unit}>{unit}</option>)}
          </select><ChevronDown size={14} aria-hidden="true" /></label>
          <button className="button wallet-button" onClick={() => open("wallet")}><Wallet size={17} />{walletId ? `${walletId.slice(0, 4)}…${walletId.slice(-4)}` : "Connect wallet"}</button>
        </div>
      </header>
      <main className="main">
        <div className="page-heading enter">
          <div>
            <div className={`mode-label ${demo ? "" : "live"}`}>{demo ? <FlaskConical size={13} /> : <Radio size={13} />}{demo ? "Demo workspace" : delayed ? "Prices delayed" : "Live workspace"}</div>
            <h1>{section === "Overview" ? "Your targets." : section === "Targets" ? "All targets." : `${section}.`}</h1>
            <p>{section === "Overview" ? "Track crypto in the currency you think in." : section === "Targets" ? "Manage your buy and sell alerts." :
              section === "Activity" ? "Review target hits and completed swaps." : "Manage your wallet and alert preferences."}</p>
          </div>
          {(section === "Overview" || section === "Targets") && <button className="button primary" onClick={() => open("create")}><Plus size={20} /> New target</button>}
        </div>
        {section === "Overview" && <div className="overview-grid enter">
          <section className="market-panel" aria-label="Market watch">
            <div className="market-top">
              <div className="market-selector"><TokenMark token={token} small /><label><select aria-label="Market token" value={token}
                onChange={event => changeChart(event.target.value as Token, currency, days)}>
                {TOKEN_LIST.map(item => <option key={item} value={item}>{tokens[item].name}</option>)}</select><ChevronDown size={14} /></label></div>
              <div className="period" aria-label="Chart range">{[[1, "1D"], [7, "1W"], [30, "1M"]].map(([value, label]) =>
                <button key={value} aria-pressed={days === value} onClick={() => changeChart(token, currency, Number(value))}>{label}</button>)}</div>
            </div>
            <div className="market-value"><strong>{money(current, currency)}</strong><span>{token} / {currency}</span></div>
            {liveChange !== undefined && <div className="market-change"><span>{liveChange >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}{pct(liveChange)}</span> <small>{days === 1 ? "Past 24 hours" : `Past ${days} days`}</small></div>}
            <Chart points={points} currency={currency} />
          </section>
          <div className="side-panels">
            <section className="summary-panel" aria-label="Target summary">
              <div className="summary-title"><Crosshair size={19} /><h2>Target summary</h2></div>
              <div className="counts"><div><strong>{watching}</strong><span>Watching</span></div><div><strong>{hit}</strong><span>Hit</span></div></div>
            </section>
            <section className="alert-panel">
              <div className="alert-top"><div className="send-icon"><Send size={20} /></div><span className="alert-label"><span />{demo ? "Demo" : session.telegram ? "Connected" : "Setup required"}</span></div>
              <div><h2>Telegram alerts</h2><p>{demo ? "See what happens when a target hits." : "Get notified when a target hits."}</p></div>
              <button className="button alert-button" onClick={() => demo ? testAlert() : open("alerts")}><Bell size={16} />{demo ? "Test an alert" : session.telegram ? "Manage alerts" : "Connect Telegram"}</button>
            </section>
          </div>
        </div>}
        {(section === "Overview" || section === "Targets") && <section className="targets-section enter" aria-label="Your targets">
          <div className="section-top"><h2>{section === "Overview" ? "My targets" : "Targets"} <span>{targets.length}</span></h2>
            <div className="filter" aria-label="Filter targets">{filters.map(item =>
              <button key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}</div></div>
          {visible.length ? <div className="target-grid">{visible.map(target => {
            const sample = activeMarket.prices[target.token]?.usd;
            const targetRate = activeMarket.rates[target.currency];
            const spark = demo && sample && targetRate ? demoHistory(target.token, 1, sample * targetRate) :
              target.token === token && target.currency === currency ? points : [];
            return <TargetCard key={target.id} target={target} market={activeMarket} points={spark} open={() => open("detail", target.id)} />;
          })}</div> : <div className="empty-panel"><Crosshair size={23} /><h3>{filter === "All targets" ? "No targets yet" : "No matching targets"}</h3>
            <p>{filter === "All targets" ? "Set a price to start watching." : "Targets will appear here as their status changes."}</p>
            {filter === "All targets" && <button className="button primary" onClick={() => open("create")}><Plus size={17} /> New target</button>}</div>}
        </section>}
        {section === "Activity" && <section className="plain-panel enter">
          {targets.filter(target => target.hitPrice !== undefined).length ? targets.filter(target => target.hitPrice !== undefined).map(target =>
            <button className="activity-row" key={target.id} onClick={() => open("detail", target.id)}><TokenMark token={target.token} /><div><strong>{target.token} {target.status === "done" ? "swap completed" : "target hit"}</strong>
              <span>{money(target.hitPrice, target.currency)}</span></div><Check size={20} /></button>) :
            <div className="empty-panel"><Activity size={24} /><h3>No activity yet</h3><p>Target hits and swaps will appear here.</p>{demo && <button className="button secondary" onClick={testAlert}>Test an alert</button>}</div>}
        </section>}
        {section === "Settings" && <section className="plain-panel enter settings-panel">
          <div><span><strong>Wallet</strong><small>{walletId || "Connect a Solana wallet to save live targets."}</small></span><button className="button secondary" onClick={() => open("wallet")}>{walletId ? "Manage" : "Connect"}</button></div>
          <div><span><strong>Telegram alerts</strong><small>{session.telegram ? "Connected" : "Send target notifications to your phone."}</small></span><button className="button secondary" onClick={() => open("alerts")}>Manage</button></div>
          <div><span><strong>Demo workspace</strong><small>Try a simulated alert and swap.</small></span><button role="switch" aria-label="Demo workspace" aria-checked={demo} className={`switch ${demo ? "on" : ""}`}
            onClick={() => walletId ? setDemo(!demo) : open("wallet")}><i /></button></div>
          {walletId && <div><span><strong>Account data</strong><small>Delete your saved targets and Telegram link.</small></span>
            <button className="button secondary danger" onClick={() => { open("wallet"); setConfirmDelete(true); }}>Delete data</button></div>}
        </section>}
        <footer><span>{demo ? "Illustrative market data" : <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko API</a>}</span><span>Swaps powered by Jupiter</span></footer>
      </main>
    </div>
    {notice && <div className="toast" role="status"><Check size={18} />{notice}</div>}
    {dialog && <Modal close={close} title={dialog === "create" ? "New target" : dialog === "wallet" ? walletId ? "Your wallet" : "Connect wallet" :
      dialog === "alerts" ? "Telegram alerts" : dialog === "swap" ? active?.status === "done" ? "Swap receipt" : "Review swap" :
        dialog === "help" ? "How it works" : "Target details"}>
      {dialog === "create" && <CreateTarget currency={currency} token={token} market={activeMarket} busy={busy} create={create} />}
      {dialog === "wallet" && (walletId ? <div className="modal-stack">
        <p className="wallet-address">{walletId}</p>
        {confirmDelete ? <><p>Delete all saved targets, sessions, and Telegram settings for this wallet?</p><button className="button dark" disabled={busy} onClick={() => void run(async () => {
          await api("account/delete", {}); setSession(inactive); setDemo(true); setLiveTargets([]); setDialog(null); notify("Account data deleted");
        })}>Delete account data</button></> : <>
          <button className="button secondary" onClick={() => { setDemo(!demo); close(); }}>{demo ? "Open live workspace" : "Try demo workspace"}</button>
          <button className="button secondary" disabled={busy} onClick={() => void run(async () => { await api("auth/logout", {}); setSession(inactive); setLiveTargets([]); setDemo(true); setDialog(null); })}>Disconnect</button>
        </>}
      </div> : <div className="modal-stack">
        <p>{session.ready ? "Choose your Solana wallet. Sign a message to link it to your workspace." : "Live wallet sign-in requires a configured database and CoinGecko key. You can explore the demo now."}</p>
        {session.ready && (wallets.length ? wallets.map(wallet => <button key={wallet.name} className="button secondary wallet-option" disabled={busy}
          onClick={() => void run(async () => {
            const account = await connectWallet(wallet);
            const challenge = await api<{ nonce: string; message: string }>("auth/challenge", { wallet: account.address });
            const signature = await signMessage(wallet, account, challenge.message);
            await api("auth/verify", { wallet: account.address, nonce: challenge.nonce, signature });
            await refreshSession();
            setLiveTargets(await api<Target[]>("targets"));
            setDemo(false);
            setDialog(executeId ? "detail" : null);
          })}><Wallet size={17} />{wallet.name}</button>) : <p>Install or open a Solana wallet such as Phantom, Solflare, or Backpack to continue.</p>)}
        <button className="button secondary" onClick={close}>Continue exploring demo</button>
      </div>)}
      {dialog === "alerts" && <div className="modal-stack">
        <p>{demo ? "Demo alerts appear in this workspace. Connect a wallet for Telegram delivery." : session.telegram ? "This wallet will receive target alerts in Telegram." : "Open the bot and press Start to link your Telegram account."}</p>
        {demo ? <button className="button primary" onClick={testAlert}>Test an alert</button> : session.telegram ?
          <button className="button secondary" disabled={busy} onClick={() => void run(async () => { await api("telegram/unlink", {}); await refreshSession(); setTelegramUrl(""); })}>Disconnect Telegram</button> :
          telegramUrl ? <><a className="button primary" href={telegramUrl} target="_blank" rel="noreferrer">Open Telegram</a><button className="button secondary" disabled={busy} onClick={() => void run(async () => {
            if (!(await refreshSession()).telegram) throw new Error("Link still pending. Press Start in Telegram first.");
          })}>Check connection</button></> :
          <button className="button primary" disabled={busy} onClick={() => void run(async () => setTelegramUrl((await api<{ url: string }>("telegram/link", {})).url))}>Get Telegram link</button>}
      </div>}
      {dialog === "detail" && (active ? <div className="modal-stack">
        <div className="detail-heading"><TokenMark token={active.token} /><div><strong>{active.direction === "sell" ? "Sell above" : "Buy below"} {money(active.threshold, active.currency)}</strong>
          <small>{active.amount} {active.direction === "sell" ? active.token : "USDC"} · {active.currency}</small></div></div>
        {active.hitPrice !== undefined && <div className="hit-message"><Check size={18} />{demo ? "Demo hit" : "Target hit"} at {money(active.hitPrice, active.currency)}</div>}
        <Movement target={active} market={activeMarket} />
        {(active.status === "hit" || active.status === "done") && <button className="button primary" onClick={() => void review(active)}>{active.status === "done" ? "View receipt" : "Review swap"}</button>}
        {active.status === "armed" && <button className="button secondary" disabled={busy} onClick={() => void changeTarget(active, "cancel")}>Pause target</button>}
        {(active.status === "hit" || active.status === "cancelled") && <button className="button secondary" disabled={busy} onClick={() => void changeTarget(active, "rearm")}>Re-arm target</button>}
      </div> : <p>{walletId ? "This target is unavailable in your workspace." : "Connect the wallet that created this target."}</p>)}
      {dialog === "swap" && active && <SwapReview target={active} market={activeMarket} demo={demo} quote={quote} busy={busy}
        receipt={receipt || (active.status === "done" ? { signature: active.signature ?? null, received: active.received ?? "—" } : null)}
        execute={() => void swap(active)} refresh={() => void review(active)} />}
      {dialog === "help" && <div className="modal-stack help-copy">
        <p><strong>Set a target.</strong> Choose a token, a price per token in your currency, and how much to swap.</p>
        <p><strong>Get an alert.</strong> When the market crosses your target, Fiat Targets can notify you on Telegram.</p>
        <p><strong>Review and sign.</strong> Review a fresh Jupiter quote. Swaps settle in tokens and USDC, with a local-currency estimate for reference.</p>
      </div>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </Modal>}
  </div>;
}

function CreateTarget({ currency, token, market, busy, create }: { currency: Currency; token: Token; market: Market; busy: boolean; create: (input: TargetInput) => Promise<void> }) {
  const [unit, setUnit] = useState(currency);
  const [asset, setAsset] = useState(token);
  const [direction, setDirection] = useState<TargetInput["direction"]>("sell");
  const [threshold, setThreshold] = useState("");
  const [amount, setAmount] = useState("");
  const [historical, setHistorical] = useState<[number, number][]>([]);
  const price = market.prices[asset]?.usd;
  const rate = market.rates[unit];
  const numericThreshold = Number(threshold);
  const valid = Number.isFinite(numericThreshold) && numericThreshold > 0 && numericThreshold <= 1e12 &&
    Boolean(amountUnits(amount, direction === "sell" ? tokens[asset].decimals : 6));
  const reached = historical.filter(([, value]) => meetsTarget(direction, value, numericThreshold)).length;

  useEffect(() => {
    if (market.mode !== "live") return;
    let current = true;
    void api<[number, number][]>(`history?token=${asset}&currency=${unit}&days=90`)
      .then(points => { if (current) setHistorical(points); }).catch(() => { if (current) setHistorical([]); });
    return () => { current = false; };
  }, [asset, unit, market.mode]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (valid && !busy) void create({ token: asset, currency: unit, direction, threshold: numericThreshold, amount });
  }
  return <form className="modal-stack form" onSubmit={submit}>
    <div className="form-row">
      <label>Token <span className="select-wrap"><select value={asset} onChange={event => { setHistorical([]); setAsset(event.target.value as Token); }}>
        {TOKEN_LIST.map(t => <option key={t} value={t}>{t} · {tokens[t].name}</option>)}</select><ChevronDown size={15} /></span></label>
      <label>Currency <span className="select-wrap"><select value={unit} onChange={event => { setHistorical([]); setUnit(event.target.value as Currency); }}>
        {CURRENCY_LIST.map(c => <option key={c} value={c}>{c} · {currencies[c]}</option>)}</select><ChevronDown size={15} /></span></label>
    </div>
    <div className="direction-picker" aria-label="Target direction">
      <button type="button" aria-pressed={direction === "sell"} onClick={() => setDirection("sell")}><ArrowUpRight size={16} /> Sell above</button>
      <button type="button" aria-pressed={direction === "buy"} onClick={() => setDirection("buy")}><ArrowDownLeft size={16} /> Buy below</button>
    </div>
    <label>Target price per {asset}<span className="field-suffix"><input required inputMode="decimal" type="number" min="0" step="any" placeholder="0.00" value={threshold} onChange={event => setThreshold(event.target.value)} /><span>{unit}</span></span></label>
    <small>{price && rate ? `Current reference price ${money(price * rate, unit)}${numericThreshold > 0 ? ` · target ≈ ${money(numericThreshold / rate, "USD")}` : ""}` : "Reference price unavailable"}</small>
    {historical.length > 0 && numericThreshold > 0 && <small>Met on {reached} of the last {historical.length} daily observations.</small>}
    <label>{direction === "sell" ? "Amount to sell" : "Amount to spend"}<span className="field-suffix"><input required inputMode="decimal" placeholder="0.00" value={amount} onChange={event => setAmount(event.target.value)} /><span>{direction === "sell" ? asset : "USDC"}</span></span></label>
    <button className="button primary" disabled={!valid || busy} type="submit">{busy ? "Creating…" : "Create target"}</button>
  </form>;
}

function SwapReview({ target, market, demo, quote, busy, receipt, execute, refresh }: {
  target: Target; market: Market; demo: boolean; quote: Quote | null; busy: boolean;
  receipt: { signature: string | null; received: string } | null; execute: () => void; refresh: () => void;
}) {
  const sell = target.direction === "sell";
  const output = sell ? "USDC" : target.token;
  const demoPrice = target.hitPrice ?? target.threshold;
  const rate = market.rates[target.currency] ?? 1;
  const estimated = demo ? sell ? Number(target.amount) * demoPrice / rate : Number(target.amount) / (demoPrice / rate) :
    quote ? Number(quote.outAmount) / 10 ** (sell ? 6 : tokens[target.token].decimals) : undefined;
  const reference = demo ? demoPrice : quote?.fiatPerToken;
  const difference = reference ? (reference / target.threshold - 1) * 100 : undefined;
  const moved = difference !== undefined && Math.abs(difference) > (quote?.slippageBps ?? 50) / 100;
  return <div className="modal-stack">
    {receipt ? <>
      <div className="hit-message"><Check size={19} />{demo ? "Simulated swap complete" : "Swap confirmed"}</div>
      <div className="detail-heading"><TokenMark token={target.token} /><div><strong>{receipt.received} {output}</strong><small>Received</small></div></div>
      {receipt.signature && <a className="button secondary" href={`https://solscan.io/tx/${receipt.signature}`} target="_blank" rel="noreferrer">View on Solscan</a>}
    </> : <>
      {demo && <div className="mode-label"><FlaskConical size={15} /> Simulated quote</div>}
      <div className="quote-values"><div><span>You pay</span><strong>{target.amount} {sell ? target.token : "USDC"}</strong></div>
        <div><span>Estimated receive</span><strong>{estimated === undefined ? "—" : estimated.toLocaleString("en", { maximumFractionDigits: 6 })} {output}</strong></div></div>
      <div className="movement"><dl>
        <div><dt>Target price</dt><dd>{money(target.threshold, target.currency)}</dd></div>
        <div><dt>Quote per {target.token}</dt><dd>{money(reference, target.currency)}</dd></div>
        {quote && <div><dt>Slippage</dt><dd>{quote.slippageBps / 100}%</dd></div>}
      </dl></div>
      {moved && <p className="form-error">The quote differs from your target by {Math.abs(difference!).toFixed(2)}%.</p>}
      <p className="muted">Fiat values are estimates. Settlement is in {output}.</p>
      <button className="button primary" disabled={busy || (!demo && !quote)} onClick={execute}>{busy ? "Working…" : demo ? "Simulate swap" : "Review in wallet"}</button>
      {!demo && <button className="button secondary" disabled={busy} onClick={refresh}>Refresh quote</button>}
    </>}
  </div>;
}
