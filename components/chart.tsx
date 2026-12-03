"use client";

import { useEffect, useRef, useState } from "react";
import { money, type Currency } from "../lib/market";

export function Chart({ points, currency, compact = false, emptyText = "Price history unavailable" }: {
  points: [number, number][]; currency: Currency; compact?: boolean; emptyText?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element || points.length < 2) return;
    const draw = () => {
      const { width, height } = element.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      element.width = width * scale;
      element.height = height * scale;
      const ctx = element.getContext("2d");
      if (!ctx) return;
      ctx.scale(scale, scale);
      const left = compact ? 2 : 0;
      const right = width - (compact ? 3 : Math.min(62, width * 0.23));
      const top = compact ? 3 : 13;
      const bottom = height - (compact ? 3 : 26);
      const values = points.map(p => p[1]);
      const lo = Math.min(...values);
      const hi = Math.max(...values);
      const span = hi - lo || hi * 0.02 || 1;
      const min = lo - span * 0.12;
      const max = hi + span * 0.14;
      const xs = (i: number) => left + (right - left) * i / (points.length - 1);
      const ys = (value: number) => bottom - (bottom - top) * (value - min) / (max - min);
      if (!compact) {
        ctx.font = '11px "Helvetica Neue", sans-serif';
        ctx.fillStyle = "#676b59";
        ctx.textAlign = "right";
        for (let i = 0; i < 4; i++) {
          const y = top + (bottom - top) * i / 3;
          ctx.strokeStyle = "#cfd2bf";
          ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right + 5, y); ctx.stroke();
          const value = max - (max - min) * i / 3;
          const label = value >= 10000
            ? Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value)
            : money(value, currency);
          ctx.fillText(label, width - 2, y + 4);
        }
        const days = (points.at(-1)![0] - points[0][0]) / 86400000;
        const date = new Intl.DateTimeFormat("en", days < 2 ? { hour: "numeric", hour12: false, timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" });
        for (let i = 0; i < 5; i++) {
          const index = Math.round((points.length - 1) * i / 4);
          const label = date.format(points[index][0]);
          ctx.textAlign = i === 0 ? "left" : i === 4 ? "right" : "center";
          ctx.fillText(days < 2 ? `${label}:00` : label, xs(index), height - 4);
        }
      }
      const trace = () => {
        ctx.beginPath();
        points.forEach((p, i) => i ? ctx.lineTo(xs(i), ys(p[1])) : ctx.moveTo(xs(i), ys(p[1])));
      };
      if (!compact) {
        trace();
        ctx.lineTo(right, bottom); ctx.lineTo(left, bottom); ctx.closePath();
        const fill = ctx.createLinearGradient(0, top, 0, bottom);
        fill.addColorStop(0, "rgba(157,175,84,.34)");
        fill.addColorStop(1, "rgba(173,188,114,0.015)");
        ctx.fillStyle = fill; ctx.fill();
      }
      trace();
      ctx.strokeStyle = compact ? "#7a8249" : "#59652f";
      ctx.lineWidth = compact ? 1.65 : 2.2; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke();
      if (!compact) {
        const index = Math.min(selected ?? points.length - 1, points.length - 1);
        const x = xs(index);
        const y = ys(points[index][1]);
        if (selected !== null) {
          ctx.strokeStyle = "#7b8456"; ctx.lineWidth = 1;
          ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke(); ctx.setLineDash([]);
        }
        ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fillStyle = "#dcf6a1"; ctx.fill(); ctx.strokeStyle = "#59652f"; ctx.lineWidth = 2; ctx.stroke();
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    draw();
    return () => observer.disconnect();
  }, [points, currency, compact, selected]);

  return <div className={compact ? "sparkline" : "chart"}>
    {points.length > 1 ? <>
      <canvas ref={canvas} role="img" aria-label={`Price history in ${currency}`} onPointerMove={compact ? undefined : event => {
        const box = event.currentTarget.getBoundingClientRect();
        const index = Math.round((event.clientX - box.left) / (box.width - Math.min(62, box.width * 0.23)) * (points.length - 1));
        setSelected(Math.max(0, Math.min(index, points.length - 1)));
      }} onPointerLeave={() => setSelected(null)} />
      {!compact && selected !== null && points[selected] && <span className="chart-tooltip">{money(points[selected][1], currency)}</span>}
    </> : !compact && <span className="chart-empty" role="status">{emptyText}</span>}
  </div>;
}
