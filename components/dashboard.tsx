"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, ArrowDownLeft, ArrowUpRight, Bell, Check, CircleHelp, Crosshair, LayoutGrid, Plus, Radio, Send, Settings, Wallet, Waves } from "lucide-react";
import gsap from "gsap";
import { getWallets } from "@wallet-standard/app";
import { amountUnits, CURRENCY_LIST, currencies, DEMO_AMOUNTS, demoThreshold, freshPrice, money, realityCheck, TOKEN_LIST, tokens,
  type Currency, type Market, type NewTarget, type Quote, type Target, type TargetInput, type Token } from "../lib/market";
import { Chart } from "./chart";
import { Dropdown } from "./dropdown";
import { Feedback, Modal, Movement, TargetCard, TokenMark } from "./ui";
import { availableWallets, connectWallet, signMessage, signTransaction } from "./wallet";

type Section = "Overview" | "Targets" | "Activity" | "Settings";
type Filter = "All targets" | "Watching" | "Hit";
type Dialog = "create" | "wallet" | "alerts" | "detail" | "swap" | "help";
type Session = { wallet: string | null; telegram: boolean; ready: boolean };
type TelegramLink = { url: string; expiresAt: string };
const nav = [{ label: "Overview", icon: LayoutGrid }, { label: "Targets", icon: Crosshair }, { label: "Activity", icon: Activity }, { label: "Settings", icon: Settings }] as const;
const inactive: Session = { wallet: null, telegram: false, ready: false };
const filters: Filter[] = ["All targets", "Watching", "Hit"];
const QUOTE_REFRESH_MS = 30_000;
const currencyKey = "fiat-targets:currency:v1";
const waitingMarket: Market = { prices: {}, rates: {}, ratesAt: 0 };
const currencyOptions = CURRENCY_LIST.map(value => ({ value, label: currencies[value], detail: value }));
const tokenOptions = TOKEN_LIST.map(value => ({ value, label: tokens[value].name, detail: value }));

class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public appUrl?: string) { super(message); }
}

async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    cache: "no-store", signal,
    ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  }).catch(error => {
    if (signal?.aborted) throw error;
    throw new ApiError("Check your internet connection and try again.", 0, "network");
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(typeof data?.error === "string" ? data.error : "The app couldn’t complete this request. Try again shortly.",
      response.status, data?.code, data?.appUrl);
  }
  return data;
}
const pct = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
type Issue = { title: string; message: string; appUrl?: string };

function toIssue(error: unknown, title: string): Issue {
  if (error instanceof ApiError) {
    if (error.code === "origin_mismatch") {
      return { title: "App address isn’t recognized", message: error.message,
        appUrl: error.appUrl?.startsWith("https://") ? error.appUrl : undefined };
    }
    if (error.code === "network") return { title: "Couldn’t reach Fiat Targets", message: error.message };
    if (error.code === "wallet_database") return { title: "Wallet database unavailable", message: error.message };
    if (error.code === "telegram_unavailable") return { title: "Telegram connection unavailable", message: error.message };
    if (error.code === "wallet_verification") return { title: "Wallet sign-in didn’t complete", message: error.message };
    return { title, message: error.message };
  }
  if (error instanceof Error && /reject|denied|cancel/i.test(error.message)) {
    return { title: "Wallet request cancelled", message: "Try again when you’re ready to approve the request in your wallet." };
  }
  return { title, message: error instanceof Error ? error.message : "Something went wrong. Try again." };
}

export function Dashboard({ executeId }: { executeId?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<Section>("Overview");
  const [currency, setCurrency] = useState<Currency>("EUR");
  const [token, setToken] = useState<Token>("SOL");
  const [days, setDays] = useState(1);
  const [filter, setFilter] = useState<Filter>("All targets");
  const [market, setMarket] = useState<Market | null>(null);
  const [session, setSession] = useState<Session>(inactive);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [sessionError, setSessionError] = useState<Issue | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetsLoadedFor, setTargetsLoadedFor] = useState<string | null>(null);
  const [targetsError, setTargetsError] = useState<Issue | null>(null);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [historyError, setHistoryError] = useState<Issue | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyRetry, setHistoryRetry] = useState(0);
  const [pollRetry, setPollRetry] = useState(0);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [afterConnect, setAfterConnect] = useState<"create" | "alerts" | "detail" | null>(null);
  const [activeId, setActiveId] = useState<string | null>(executeId ?? null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<Issue | null>(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const quotedAt = useRef(0);
  const [receipt, setReceipt] = useState<{ signature: string | null; received: string } | null>(null);
  const [wallets, setWallets] = useState<ReturnType<typeof availableWallets>>([]);
  const [telegramLink, setTelegramLink] = useState<TelegramLink | null>(null);
  const [telegramChecked, setTelegramChecked] = useState(false);
  const [marketError, setMarketError] = useState<Issue | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const walletId = session.wallet;

  useEffect(() => {
    setTelegramLink(null);
    setTelegramChecked(false);
  }, [walletId]);

  useEffect(() => {
    try {
      const unit = localStorage.getItem(currencyKey);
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
      localStorage.setItem(currencyKey, currency);
    } catch { /* the display currency remains available in memory */ }
  }, [loaded, currency]);

  const refreshSession = useCallback(async () => {
    try {
      const data = await api<Session>("session");
      setSession(data);
      setSessionError(null);
      return data;
    } catch (error) {
      setSessionError(toIssue(error, "Wallet status unavailable"));
      throw error;
    } finally {
      setSessionChecked(true);
    }
  }, []);

  useEffect(() => {
    let current = true;
    void refreshSession().then(data => {
      if (!current) return;
      if (executeId) {
        if (!data.wallet) setAfterConnect("detail");
        setDialog(data.wallet ? "detail" : "wallet");
      }
    }).catch(() => {
      if (current && executeId) { setAfterConnect("detail"); setDialog("wallet"); }
    });
    return () => { current = false; };
  }, [executeId, refreshSession]);

  useEffect(() => {
    let current = true;
    const poll = () => {
      void api<Market>("market").then(data => {
        if (current) { setMarket(data); setMarketError(null); }
      }).catch(error => { if (current) setMarketError(toIssue(error, "Live prices unavailable")); });
      if (!walletId) return;
      void api<Target[]>("targets").then(data => {
        if (current) { setTargets(data); setTargetsLoadedFor(walletId); setTargetsError(null); }
      }).catch(error => { if (current) setTargetsError(toIssue(error, "Couldn’t load your targets")); });
      void refreshSession().catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 12_000);
    return () => { current = false; clearInterval(timer); };
  }, [walletId, refreshSession, pollRetry]);

  const activeMarket = market ?? waitingMarket;
  const active = targets.find(target => target.id === activeId);
  const rate = activeMarket.rates[currency];
  const spot = activeMarket.prices[token]?.usd;
  const current = rate && spot ? rate * spot : undefined;
  const delay = market && !freshPrice(market, token, currency);
  const marketStatus = !market ? marketError ? "Market unavailable" : "Loading market" : marketError || delay ? "Prices delayed" : "Live market";
  const watching = targets.filter(target => target.status === "armed").length;
  const hit = targets.filter(target => target.status === "hit" || target.status === "done").length;
  const targetsLoading = Boolean(walletId && targetsLoadedFor !== walletId && !targetsError);
  const telegramLinkExpired = telegramLink !== null && Date.parse(telegramLink.expiresAt) <= Date.now();

  useEffect(() => {
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError(null);
    void api<[number, number][]>(`history?token=${token}&currency=${currency}&days=${days}`, undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setPoints(data); })
      .catch(error => { if (!controller.signal.aborted) setHistoryError(toIssue(error, "Price history unavailable")); })
      .finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    return () => controller.abort();
  }, [token, currency, days, historyRetry]);
  const visible = targets.filter(target => filter === "All targets" || (filter === "Watching" && target.status === "armed") ||
    (filter === "Hit" && (target.status === "hit" || target.status === "done")));
  const liveChange = points.length >= 2 ? (points.at(-1)![1] / points[0][1] - 1) * 100 : undefined;

  function open(which: Dialog, id?: string) {
    setError(null);
    setConfirmDelete(false);
    setTelegramChecked(false);
    if (id) setActiveId(id);
    if (!walletId && (which === "create" || which === "alerts")) {
      setAfterConnect(which);
      setDialog("wallet");
    } else {
      setAfterConnect(null);
      setDialog(which);
    }
  }
  function close() {
    if (busy) return;
    setDialog(null);
    setAfterConnect(null);
    setError(null);
    setQuote(null);
    setReceipt(null);
  }
  async function run(action: () => Promise<void>, title = "Couldn’t complete the request") {
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (error) { setError(toIssue(error, title)); }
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

  async function create(input: NewTarget) {
    await run(async () => {
      const target = await api<Target>("targets", input);
      setTargets(previous => [target, ...previous]);
      setDialog(null);
      setFilter("All targets");
      if (section === "Activity" || section === "Settings") setSection("Targets");
      notify("Target created");
    }, "Couldn’t create the target");
  }

  async function changeTarget(target: Target, operation: "cancel" | "rearm") {
    await run(async () => {
      const next = await api<Target>(`targets/${target.id}/${operation}`, {});
      setTargets(previous => previous.map(t => t.id === target.id ? next : t));
      notify(operation === "cancel" ? "Target paused" : "Target is watching again");
    }, "Couldn’t update the target");
  }

  async function review(target: Target) {
    setReceipt(null);
    setQuote(null);
    open("swap", target.id);
    if (target.status === "hit") await run(async () => { await fetchQuote(target); }, "Couldn’t get a swap quote");
  }

  async function fetchQuote(target: Target) {
    const fresh = await api<Quote>(`targets/${target.id}/quote`, {});
    quotedAt.current = Date.now();
    setQuote(fresh);
    return fresh;
  }

  async function swap(target: Target) {
    await run(async () => {
      if (!quote) return;
      // Quotes are only valid for about a minute, so re-quote if this one has been on screen a while.
      const current = Date.now() - quotedAt.current > QUOTE_REFRESH_MS ? await fetchQuote(target) : quote;
      let selected: { wallet: (typeof wallets)[number]; account: Awaited<ReturnType<typeof connectWallet>> } | undefined;
      for (const wallet of availableWallets()) {
        const account = wallet.accounts.find(account => account.address === walletId);
        if (account) { selected = { wallet, account }; break; }
      }
      if (!selected) throw new Error("Open the wallet you signed in with, reconnect, then request a fresh quote.");
      const signedTransaction = await signTransaction(selected.wallet, selected.account, current.transaction);
      const result = await api<{ signature: string; received: string }>(`targets/${target.id}/execute`, { requestId: current.requestId, signedTransaction });
      setReceipt(result);
      setTargets(previous => previous.map(t => t.id === target.id ? { ...t, status: "done", ...result } : t));
    }, "Swap couldn’t be confirmed");
  }

  function changeChart(nextToken: Token, nextCurrency: Currency, nextDays: number) {
    if (nextToken === token && nextCurrency === currency && nextDays === days) return;
    setPoints([]);
    setToken(nextToken);
    setCurrency(nextCurrency);
    setDays(nextDays);
  }

  function requestTelegramLink() {
    void run(async () => {
      setTelegramLink(await api<TelegramLink>("telegram/link", {}));
      setTelegramChecked(false);
    }, "Couldn’t create a Telegram link");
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
          <Dropdown label="Display currency" value={currency} options={currencyOptions} variant="currency"
            display={<><span className="currency-symbol" aria-hidden="true">{money(0, currency).replace(/[\d.,\s]/g, "")}</span>{currency}</>}
            onChange={value => changeChart(token, value, days)} />
          <button className="button wallet-button" onClick={() => open("wallet")}><Wallet size={17} />{walletId ? `${walletId.slice(0, 4)}…${walletId.slice(-4)}` : "Connect wallet"}</button>
        </div>
      </header>
      <main className="main">
        <div className="page-heading enter">
          <div>
            <div className={`mode-label ${marketStatus === "Live market" ? "live" : ""}`} role="status"><Radio size={13} />{marketStatus}</div>
            <h1>{section === "Overview" ? "Your targets." : section === "Targets" ? "All targets." : `${section}.`}</h1>
            <p>{section === "Overview" ? "Track crypto in the currency you think in." : section === "Targets" ? "Manage your buy and sell alerts." :
              section === "Activity" ? "Review target hits and completed swaps." : "Manage your wallet and alert preferences."}</p>
          </div>
          {(section === "Overview" || section === "Targets") && <button className="button primary" onClick={() => open("create")}><Plus size={20} /> New target</button>}
        </div>
        {section === "Overview" && <div className="overview-grid enter">
          <section className="market-panel" aria-label="Market watch">
            <div className="market-top">
              <div className="market-selector"><TokenMark token={token} small />
                <Dropdown label="Market token" value={token} options={tokenOptions} variant="market" onChange={value => changeChart(value, currency, days)} /></div>
              <div className="period" aria-label="Chart range">{[[1, "1D"], [7, "1W"], [30, "1M"]].map(([value, label]) =>
                <button key={value} aria-pressed={days === value} onClick={() => changeChart(token, currency, Number(value))}>{label}</button>)}</div>
            </div>
            <div className="market-value"><strong>{money(current, currency)}</strong><span>{token} / {currency}</span></div>
            {liveChange !== undefined && <div className="market-change"><span>{liveChange >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}{pct(liveChange)}</span> <small>{days === 1 ? "Past 24 hours" : `Past ${days} days`}</small></div>}
            {marketError && <Feedback {...marketError}>
              <button type="button" onClick={() => setPollRetry(value => value + 1)}>Retry prices</button>
            </Feedback>}
            {historyError ? <Feedback {...historyError}>
              <button type="button" onClick={() => setHistoryRetry(value => value + 1)}>Retry chart</button>
            </Feedback> : <Chart points={points} currency={currency} emptyText={historyLoading ? "Loading price history…" : undefined} />}
          </section>
          <div className="side-panels">
            <section className="summary-panel" aria-label="Target summary">
              <div className="summary-title"><Crosshair size={19} /><h2>Target summary</h2></div>
              <div className="counts"><div><strong>{watching}</strong><span>Watching</span></div><div><strong>{hit}</strong><span>Hit</span></div></div>
            </section>
            <section className="alert-panel">
              <div className="alert-top"><div className="send-icon"><Send size={20} /></div><span className="alert-label"><span />{session.telegram ? "Connected" : "Setup required"}</span></div>
              <div><h2>Telegram alerts</h2><p>Get notified when a target hits.</p></div>
              <button className="button alert-button" onClick={() => open("alerts")}><Bell size={16} />{session.telegram ? "Manage alerts" : "Connect Telegram"}</button>
            </section>
          </div>
        </div>}
        {(section === "Overview" || section === "Targets") && <section className="targets-section enter" aria-label="Your targets">
          <div className="section-top"><h2>{section === "Overview" ? "My targets" : "Targets"} <span>{targets.length}</span></h2>
            <div className="filter" aria-label="Filter targets">{filters.map(item =>
              <button key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}</div></div>
          {targetsError && walletId && <Feedback {...targetsError}>
            <button type="button" onClick={() => { setTargetsError(null); setPollRetry(value => value + 1); }}>Retry targets</button>
          </Feedback>}
          {targetsLoading ? <div className="empty-panel" role="status">Loading your targets…</div> : visible.length ? <div className="target-grid">{visible.map(target => {
            const spark = days === 1 && target.token === token && target.currency === currency ? points : [];
            return <TargetCard key={target.id} target={target} market={activeMarket} points={spark} open={() => open("detail", target.id)} />;
          })}</div> : !(targetsError && walletId) && <div className="empty-panel"><Crosshair size={23} /><h3>{!walletId ? "Connect your wallet to get started" : filter === "All targets" ? "No targets yet" : "No matching targets"}</h3>
            <p>{!walletId ? "Sign in to create and manage live targets." : filter === "All targets" ? "Set a price to start watching." : "Targets will appear here as their status changes."}</p>
            {filter === "All targets" && <button className="button primary" onClick={() => open("create")}>{walletId ? <Plus size={17} /> : <Wallet size={17} />}{walletId ? "New target" : "Connect wallet"}</button>}</div>}
        </section>}
        {section === "Activity" && <section className="plain-panel enter">
          {targets.filter(target => target.hitPrice !== undefined).length ? targets.filter(target => target.hitPrice !== undefined).map(target =>
            <button className="activity-row" key={target.id} onClick={() => open("detail", target.id)}><TokenMark token={target.token} /><div><strong>{target.token} {target.status === "done" ? "swap completed" : "target hit"}</strong>
              <span>{money(target.hitPrice, target.currency)}</span></div><Check size={20} /></button>) :
            <div className="empty-panel"><Activity size={24} /><h3>No activity yet</h3><p>Target hits and swaps will appear here.</p></div>}
        </section>}
        {section === "Settings" && <section className="plain-panel enter settings-panel">
          <div><span><strong>Wallet</strong><small>{walletId || "Connect a Solana wallet to save live targets."}</small></span><button className="button secondary" onClick={() => open("wallet")}>{walletId ? "Manage" : "Connect"}</button></div>
          <div><span><strong>Telegram alerts</strong><small>{session.telegram ? "Connected" : "Send target notifications to your phone."}</small></span><button className="button secondary" onClick={() => open("alerts")}>Manage</button></div>
          {walletId && <div><span><strong>Account data</strong><small>Delete your saved targets and Telegram link.</small></span>
            <button className="button secondary danger" onClick={() => { open("wallet"); setConfirmDelete(true); }}>Delete data</button></div>}
        </section>}
        <footer><span><a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko API</a></span><span>Swaps powered by Jupiter</span></footer>
      </main>
    </div>
    {notice && <div className="toast" role="status"><Check size={18} />{notice}</div>}
    {dialog && <Modal close={close} title={dialog === "create" ? "New target" : dialog === "wallet" ? walletId ? "Your wallet" : "Connect wallet" :
      dialog === "alerts" ? "Telegram alerts" : dialog === "swap" ? active?.status === "done" ? "Swap receipt" : "Review swap" :
        dialog === "help" ? "How it works" : "Target details"}>
      {error && <Feedback {...error}>{error.appUrl && <a href={error.appUrl}>Open Fiat Targets</a>}</Feedback>}
      {dialog === "create" && <CreateTarget currency={currency} token={token} market={activeMarket} busy={busy} create={create} />}
      {dialog === "wallet" && (walletId ? <div className="modal-stack">
        <p className="wallet-address">{walletId}</p>
        {confirmDelete ? <><p>Delete all saved targets, sessions, and Telegram settings for this wallet?</p><button className="button dark" disabled={busy} onClick={() => void run(async () => {
          await api("account/delete", {}); setSession({ ...session, wallet: null, telegram: false }); setTargets([]); setDialog(null); notify("Account data deleted");
        })}>Delete account data</button></> : <>
          <button className="button secondary" disabled={busy} onClick={() => void run(async () => { await api("auth/logout", {}); setSession({ ...session, wallet: null, telegram: false }); setTargets([]); setDialog(null); })}>Disconnect</button>
        </>}
      </div> : <div className="modal-stack">
        {!sessionChecked ? <p role="status">Checking wallet sign-in…</p> : sessionError ? <Feedback {...sessionError}>
          <button type="button" disabled={busy} onClick={() => {
            setError(null);
            setSessionError(null);
            setSessionChecked(false);
            void refreshSession().catch(() => {});
          }}>Retry connection</button>
        </Feedback> : !session.ready ? <Feedback title="Wallet sign-in isn’t ready" message="The server needs a Postgres connection and CoinGecko API key." /> :
          <p>Choose your Solana wallet. Sign a message to link it to your workspace.</p>}
        {session.ready && !sessionError && (wallets.length ? wallets.map(wallet => <button key={wallet.name} className="button secondary wallet-option" disabled={busy}
          onClick={() => void run(async () => {
            const account = await connectWallet(wallet);
            const challenge = await api<{ nonce: string; message: string }>("auth/challenge", { wallet: account.address });
            const signature = await signMessage(wallet, account, challenge.message);
            await api("auth/verify", { wallet: account.address, nonce: challenge.nonce, signature });
            await refreshSession();
            setDialog(afterConnect);
            setAfterConnect(null);
          }, "Couldn’t connect your wallet")}><Wallet size={17} />{wallet.name}</button>) :
          <Feedback tone="info" title="No Solana wallet detected" message="Open this page in Phantom, Solflare, or Backpack, or enable a wallet extension and try again." />)}
        {busy && <p className="muted" role="status">Check your wallet for a request…</p>}
        <button className="button secondary" onClick={close}>Back to dashboard</button>
      </div>)}
      {dialog === "alerts" && <div className="modal-stack">
        {session.telegram ? <>
          <div className="hit-message" role="status"><Check size={18} />Telegram connected</div>
          <p>This wallet will receive target alerts in Telegram.</p>
          <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
            await api("telegram/unlink", {});
            setTelegramLink(null);
            setTelegramChecked(false);
            await refreshSession();
          }, "Couldn’t disconnect Telegram")}>Disconnect Telegram</button>
        </> : telegramLink && !telegramLinkExpired ? <>
          <p>Open Telegram from this link and tap <strong>Start</strong>. The link carries a one-time code that expires in 10 minutes.</p>
          {telegramChecked && <Feedback tone="info" title="Waiting for Telegram" message="Open the link below again and tap Start in that chat. If you’re switching devices, send the full command shown below." />}
          <a className="button primary" href={telegramLink.url} target="_blank" rel="noreferrer">Open Telegram</a>
          <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
            setTelegramChecked(!(await refreshSession()).telegram);
          }, "Couldn’t check Telegram")}>{busy ? "Checking…" : "Check connection"}</button>
          <details className="telegram-manual">
            <summary>Using Telegram on another device?</summary>
            <p>In your bot chat, send this entire command, including the code.</p>
            <input className="telegram-command" aria-label="One-time Telegram start command" readOnly
              value={`/start ${new URL(telegramLink.url).searchParams.get("start") ?? ""}`} onFocus={event => event.target.select()} />
          </details>
          <button type="button" className="telegram-refresh" disabled={busy} onClick={requestTelegramLink}>Get a new link</button>
        </> : <>
          {telegramLinkExpired ? <Feedback tone="info" title="This Telegram link expired" message="Get a new link to continue." /> :
            <p>Create a one-time link to connect this wallet to your Telegram bot.</p>}
          <button className="button primary" disabled={busy} onClick={requestTelegramLink}>{busy ? "Checking the webhook…" : telegramLinkExpired ? "Get a new link" : "Get Telegram link"}</button>
        </>}
      </div>}
      {dialog === "detail" && (active ? <div className="modal-stack">
        <div className="detail-heading"><TokenMark token={active.token} /><div><strong>{active.direction === "sell" ? "Sell above" : "Buy below"} {money(active.threshold, active.currency)}</strong>
          <small>{active.amount} {active.direction === "sell" ? active.token : "USDC"} · {active.currency}{active.demo ? " · Demo target" : ""}</small></div></div>
        {active.hitPrice !== undefined && <div className="hit-message"><Check size={18} />Target hit at {money(active.hitPrice, active.currency)}</div>}
        <Movement target={active} market={activeMarket} />
        {(active.status === "hit" || active.status === "done") && <button className="button primary" onClick={() => void review(active)}>{active.status === "done" ? "View receipt" : "Review swap"}</button>}
        {active.status === "armed" && <button className="button secondary" disabled={busy} onClick={() => void changeTarget(active, "cancel")}>Pause target</button>}
        {(active.status === "hit" || active.status === "cancelled") && <button className="button secondary" disabled={busy} onClick={() => void changeTarget(active, "rearm")}>Re-arm target</button>}
      </div> : targetsLoading ? <p role="status">Loading target…</p> : targetsError ? <Feedback {...targetsError} /> :
        <Feedback tone="info" title="Target unavailable" message="Open this link with the wallet that created the target." />)}
      {dialog === "swap" && active && <SwapReview target={active} quote={quote} busy={busy}
        receipt={receipt || (active.status === "done" ? { signature: active.signature ?? null, received: active.received ?? "—" } : null)}
        execute={() => void swap(active)} refresh={() => void review(active)} />}
      {dialog === "help" && <div className="modal-stack help-copy">
        <p><strong>Set a target.</strong> Choose a token, a price per token in your currency, and how much to swap.</p>
        <p><strong>Try it quickly.</strong> Turn on demo mode when creating a target to set it 0.2% past the live price. It hits within about a minute.</p>
        <p><strong>Get an alert.</strong> When the market crosses your target, Fiat Targets can notify you on Telegram.</p>
        <p><strong>Review and sign.</strong> Review a fresh Jupiter quote. Swaps settle in tokens and USDC, with a local-currency estimate for reference.</p>
      </div>}
    </Modal>}
  </div>;
}

function CreateTarget({ currency, token, market, busy, create }: { currency: Currency; token: Token; market: Market; busy: boolean; create: (input: NewTarget) => Promise<void> }) {
  const [unit, setUnit] = useState(currency);
  const [asset, setAsset] = useState(token);
  const [direction, setDirection] = useState<TargetInput["direction"]>("sell");
  const [threshold, setThreshold] = useState("");
  const [amount, setAmount] = useState("");
  const [demo, setDemo] = useState(false);
  const [historical, setHistorical] = useState<[number, number][]>([]);
  const [historyFailed, setHistoryFailed] = useState(false);
  const price = market.prices[asset]?.usd;
  const rate = market.rates[unit];
  const live = price && rate ? price * rate : undefined;
  const numericThreshold = demo ? live ? demoThreshold(direction, live) : NaN : Number(threshold);
  const decimals = direction === "sell" ? tokens[asset].decimals : 6;
  const validPrice = Number.isFinite(numericThreshold) && numericThreshold > 0 && numericThreshold <= 1e12;
  const validAmount = Boolean(amountUnits(amount, decimals));
  const valid = validPrice && validAmount;
  const check = !demo && validPrice && historical.length ? realityCheck(historical, direction, numericThreshold) : undefined;

  function toggleDemo(on: boolean) {
    setDemo(on);
    if (on && !amount) setAmount(direction === "sell" ? DEMO_AMOUNTS[asset] : "1");
  }

  useEffect(() => {
    let current = true;
    setHistoryFailed(false);
    void api<[number, number][]>(`history?token=${asset}&currency=${unit}&days=90`)
      .then(points => { if (current) setHistorical(points); })
      .catch(() => { if (current) { setHistorical([]); setHistoryFailed(true); } });
    return () => { current = false; };
  }, [asset, unit]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (valid && !busy) void create({ token: asset, currency: unit, direction, threshold: numericThreshold, amount, ...(demo ? { demo: true } : {}) });
  }
  return <form className="modal-stack form" onSubmit={submit}>
    <div className="form-row">
      <div className="form-field"><span>Token</span>
        <Dropdown label="Token" value={asset} options={tokenOptions} disabled={busy} display={`${asset} · ${tokens[asset].name}`}
          onChange={value => { if (value !== asset) { setHistorical([]); setAsset(value); } }} /></div>
      <div className="form-field"><span>Currency</span>
        <Dropdown label="Currency" value={unit} options={currencyOptions} disabled={busy} display={`${unit} · ${currencies[unit]}`}
          onChange={value => { if (value !== unit) { setHistorical([]); setUnit(value); } }} /></div>
    </div>
    <div className="direction-picker" aria-label="Target direction">
      <button type="button" aria-pressed={direction === "sell"} onClick={() => setDirection("sell")}><ArrowUpRight size={16} /> Sell above</button>
      <button type="button" aria-pressed={direction === "buy"} onClick={() => setDirection("buy")}><ArrowDownLeft size={16} /> Buy below</button>
    </div>
    <label className="demo-toggle"><input type="checkbox" checked={demo} disabled={busy} onChange={event => toggleDemo(event.target.checked)} />
      <span><strong>Demo mode</strong><small>Sets the target 0.2% past the live price, so it hits within about a minute.</small></span></label>
    <label>Target price per {asset}<span className="field-suffix"><input required={!demo} disabled={demo} inputMode="decimal" type="number" min="0" step="any" placeholder="0.00"
      value={demo ? validPrice ? String(numericThreshold) : "" : threshold}
      aria-invalid={Boolean(!demo && threshold && !validPrice)} aria-describedby={!demo && threshold && !validPrice ? "target-price-error" : undefined}
      onChange={event => setThreshold(event.target.value)} /><span>{unit}</span></span>
      {!demo && threshold && !validPrice && <small className="field-error" id="target-price-error">Enter a price above zero and at most one trillion.</small>}</label>
    <small>{live && rate ? `Current reference price ${money(live, unit)}${validPrice ? ` · target ≈ ${money(numericThreshold / rate, "USD")}` : ""}` : "Reference price unavailable"}</small>
    {demo ? <small>The server sets the final price from the live feed when you create the target. The swap is real, so keep the amount small.</small> :
      check ? <small className="reality-check">{check.daysMet === 0 ? `Not reached on any of the last ${check.days} days.` :
        `Reached on ${check.daysMet} of the last ${check.days} days${check.lastMetAt ? `, most recently ${new Date(check.lastMetAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}.`}
        {" "}Based on CoinGecko history in {unit}.</small> :
      historyFailed && validPrice ? <small>Price history is unavailable, so the 90-day check is skipped.</small> : null}
    <label>{direction === "sell" ? "Amount to sell" : "Amount to spend"}<span className="field-suffix"><input required inputMode="decimal" placeholder="0.00" value={amount}
      aria-invalid={Boolean(amount && !validAmount)} aria-describedby={amount && !validAmount ? "target-amount-error" : undefined}
      onChange={event => setAmount(event.target.value)} /><span>{direction === "sell" ? asset : "USDC"}</span></span>
      {amount && !validAmount && <small className="field-error" id="target-amount-error">Enter a positive amount with up to {decimals} decimal places.</small>}</label>
    <button className="button primary" disabled={!valid || busy} type="submit">{busy ? "Creating…" : "Create target"}</button>
  </form>;
}

function SwapReview({ target, quote, busy, receipt, execute, refresh }: {
  target: Target; quote: Quote | null; busy: boolean;
  receipt: { signature: string | null; received: string } | null; execute: () => void; refresh: () => void;
}) {
  const sell = target.direction === "sell";
  const output = sell ? "USDC" : target.token;
  const estimated = quote ? Number(quote.outAmount) / 10 ** (sell ? 6 : tokens[target.token].decimals) : undefined;
  const reference = quote?.fiatPerToken;
  const difference = reference ? (reference / target.threshold - 1) * 100 : undefined;
  const moved = difference !== undefined && Math.abs(difference) > (quote?.slippageBps ?? 50) / 100;
  return <div className="modal-stack">
    {receipt ? <>
      <div className="hit-message"><Check size={19} />Swap confirmed</div>
      <div className="detail-heading"><TokenMark token={target.token} /><div><strong>{receipt.received} {output}</strong><small>Received</small></div></div>
      {receipt.signature && <a className="button secondary" href={`https://solscan.io/tx/${receipt.signature}`} target="_blank" rel="noreferrer">View on Solscan</a>}
    </> : <>
      <div className="quote-values"><div><span>You pay</span><strong>{target.amount} {sell ? target.token : "USDC"}</strong></div>
        <div><span>Estimated receive</span><strong>{estimated === undefined ? "—" : estimated.toLocaleString("en", { maximumFractionDigits: 6 })} {output}</strong></div></div>
      <div className="movement"><dl>
        <div><dt>Target price</dt><dd>{money(target.threshold, target.currency)}</dd></div>
        <div><dt>Quote per {target.token}</dt><dd>{money(reference, target.currency)}</dd></div>
        {quote && <div><dt>Slippage</dt><dd>{quote.slippageBps / 100}%</dd></div>}
      </dl></div>
      {moved && <Feedback tone="info" title="Price moved since your target" message={`The current quote differs from your target by ${Math.abs(difference!).toFixed(2)}%.`} />}
      <p className="muted">Fiat values are estimates. Settlement is in {output}.</p>
      <button className="button primary" disabled={busy || !quote} onClick={execute}>{busy ? "Working…" : "Review in wallet"}</button>
      <button className="button secondary" disabled={busy} onClick={refresh}>Refresh quote</button>
    </>}
  </div>;
}
