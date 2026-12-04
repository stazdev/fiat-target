"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownLeft, ArrowUpRight, Check, ChevronRight, CircleAlert, CircleDot, Info, Orbit, X } from "lucide-react";
import gsap from "gsap";
import { type Currency, type Market, type Target, type Token, money, movement, tokens } from "../lib/market";
import { Chart } from "./chart";

export function TokenMark({ token, small = false }: { token: Token; small?: boolean }) {
  return <span className={`token-mark ${token.toLowerCase()} ${small ? "small" : ""}`} aria-hidden="true">
    {token === "SOL" ? <span className="sol-mark"><i /><i /><i /></span> :
      token === "JUP" ? <Orbit size={small ? 17 : 23} strokeWidth={2.4} /> : <strong>B</strong>}
  </span>;
}

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    const motion = gsap.matchMedia();
    motion.add("(prefers-reduced-motion: no-preference)", () => {
      if (element) gsap.fromTo(element, { opacity: 0, y: 12, scale: 0.985 }, { opacity: 1, y: 0, scale: 1, duration: 0.32, ease: "power2.out" });
    });
    return () => motion.revert();
  }, []);
  return <dialog ref={dialog} className="modal" aria-labelledby="modal-title" onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal-inner">
      <div className="modal-header"><h2 id="modal-title">{title}</h2><button className="icon-button" onClick={close} aria-label="Close"><X size={20} /></button></div>
      {children}
    </div>
  </dialog>;
}

export function Feedback({ title, message, tone = "error", children }: {
  title: string; message?: string; tone?: "error" | "info"; children?: ReactNode;
}) {
  const Icon = tone === "error" ? CircleAlert : Info;
  return <div className={`feedback feedback-${tone}`} role={tone === "error" ? "alert" : "status"}>
    <Icon size={18} aria-hidden="true" />
    <div>
      <strong>{title}</strong>
      {message && <p>{message}</p>}
      {children && <div className="feedback-actions">{children}</div>}
    </div>
  </div>;
}

export function FiatValue({ value, currency }: { value?: number; currency: Currency }) {
  return <>{money(value, currency)}</>;
}

export function TargetCard({ target, market, points, open }: { target: Target; market: Market; points: [number, number][]; open: () => void }) {
  const [history, setHistory] = useState<[number, number][]>([]);
  const needsHistory = points.length === 0;
  useEffect(() => {
    if (!needsHistory) return;
    const controller = new AbortController();
    fetch(`/api/history?token=${target.token}&currency=${target.currency}&days=1`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : [])
      .then(data => { if (!controller.signal.aborted) setHistory(data); })
      .catch(() => {});
    return () => controller.abort();
  }, [needsHistory, target.token, target.currency]);
  const price = market.prices[target.token]?.usd;
  const rate = market.rates[target.currency];
  const current = price && rate ? price * rate : undefined;
  const distance = current ? (target.direction === "sell" ? target.threshold - current : current - target.threshold) / current * 100 : undefined;
  const met = distance !== undefined && distance <= 0;
  const progress = current ? Math.min(100, (target.direction === "sell" ? current / target.threshold : target.threshold / current) * 100) : 0;
  const icon = target.status === "hit" || target.status === "done" ? <Check size={13} /> : <CircleDot size={12} />;
  return <article className="target-card">
    <button className="target-top" onClick={open} aria-label={`View ${target.token} ${target.direction} target`}>
      <TokenMark token={target.token} />
      <span className="target-name"><strong>{target.token}{target.demo && <span className="demo-tag">Demo</span>}</strong><small>{tokens[target.token].name}</small></span>
      <span className={`status ${target.status}`}>{icon}{({ armed: "Watching", hit: "Hit", done: "Swapped", cancelled: "Paused" })[target.status]}</span>
      <ChevronRight size={17} className="target-chevron" />
    </button>
    <div className="target-prices">
      <div><span>Current price</span><strong><FiatValue value={current} currency={target.currency} /></strong></div>
      <Chart points={needsHistory ? history : points} currency={target.currency} compact />
      <div><span>{target.direction === "sell" ? "Sell above" : "Buy below"}</span><strong><FiatValue value={target.threshold} currency={target.currency} /></strong></div>
    </div>
    <div className="progress-track"><div style={{ width: `${progress}%` }} /></div>
    <div className="target-foot">
      <span>{distance === undefined ? "Price unavailable" : met ? "At target" : <>{distance.toFixed(1)}% to target</>}</span>
      <span className="direction">{target.direction === "sell" ? <ArrowUpRight size={15} /> : <ArrowDownLeft size={15} />}{target.amount} {target.direction === "sell" ? target.token : "USDC"}</span>
    </div>
  </article>;
}

export function Movement({ target, market }: { target: Target; market: Market }) {
  const usd = market.prices[target.token]?.usd;
  const rate = market.rates[target.currency];
  if (!usd || !rate) return null;
  const result = movement(usd, rate, target.baseUsd, target.baseRate);
  return <div className="movement">
    <div><strong>Why did it move?</strong><small>Since this target was created</small></div>
    <dl>{[[`${target.token} in USD`, result.crypto], [`USD → ${target.currency}`, result.fx], ["Combined move", result.total]].map(([label, number]) =>
      <div key={label}><dt>{label}</dt><dd>{Number(number) >= 0 ? "+" : ""}{Number(number).toFixed(2)}%</dd></div>)}</dl>
  </div>;
}
