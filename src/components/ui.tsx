"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { Chart } from "@/components/Chart";
import remarkGfm from "remark-gfm";
import { ArrowUpRight, Check, Copy, FileText, Library, Sparkles, X } from "lucide-react";
import type { Source } from "@/lib/types";

/** Renders AI output as formatted Markdown (tables, lists, bold). Raw HTML is never rendered. */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
          table: ({ node: _node, ...props }) => <div className="md-table"><table {...props} /></div>,
          pre: ({ node: _node, children, ...props }) => {
            const child = Array.isArray(children) ? children[0] : children;
            const el = child as { props?: { className?: string; children?: unknown } } | undefined;
            if (el?.props?.className?.includes("language-chart")) return <Chart source={String(el.props.children ?? "").trim()} />;
            return <pre {...props}>{children}</pre>;
          }
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="text-btn"
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
      }}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : label}
    </button>
  );
}

export function SourceList({ sources }: { sources?: Source[] }) {
  if (!sources?.length) return null;
  return (
    <div className="source-list">
      <span>Sources</span>
      {sources.map(s => <small key={s.id}><FileText size={12} />{s.name}</small>)}
    </div>
  );
}

export function Modal({ onClose, children, className = "", label }: { onClose: () => void; children: ReactNode; className?: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const first = ref.current?.querySelector<HTMLElement>("input, textarea, select");
    first?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={`modal-card ${className}`} role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>
  );
}

export function ModalHead({ eyebrow, icon, title, subtitle, onClose }: { eyebrow: string; icon: ReactNode; title: string; subtitle?: string; onClose: () => void }) {
  return (
    <div className="modal-head">
      <div><div className="eyebrow">{icon} {eyebrow}</div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
    </div>
  );
}

export function InlineError({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  if (!message) return null;
  return (
    <div className="alert" role="alert">
      <span>{message}</span>
      {onDismiss && <button onClick={onDismiss} aria-label="Dismiss"><X size={15} /></button>}
    </div>
  );
}

export function Stat({ icon, label, value, note, tone }: { icon: ReactNode; label: string; value: ReactNode; note: string; tone?: "warn" }) {
  return (
    <div className={`stat-card ${tone === "warn" ? "stat-warn" : ""}`}>
      <div className="stat-top"><div className="stat-icon">{icon}</div><span className="stat-trend">Live</span></div>
      <div className="stat-value">{value}</div><strong>{label}</strong><small>{note}</small>
    </div>
  );
}

export function Feature({ icon, title, text, action, onClick, color }: { icon: ReactNode; title: string; text: string; action: string; onClick: () => void; color: "blue" | "peach" | "yellow" | "lime" }) {
  return (
    <button className={`feature-card c-${color}`} onClick={onClick}>
      <div className="feature-icon">{icon}</div><h3>{title}</h3><p>{text}</p><span>{action}<ArrowUpRight size={16} /></span>
    </button>
  );
}

export type StickerTone = "blue" | "yellow" | "peach" | "lime" | "red";

/** Small credit line fixed at the bottom centre of every screen. */
export function Watermark() {
  return (
    <div className="watermark">
      <strong>Nexora AI - Your Company Brain</strong> by imtiaz.ahd20@gmail.com
    </div>
  );
}

export function Sticker({ children, tone = "blue", tilt = "l" }: { children: ReactNode; tone?: StickerTone; tilt?: "l" | "r" }) {
  return <span className={`sticker ${tone === "blue" ? "" : tone} ${tilt === "r" ? "tilt-r" : ""}`}>{children}</span>;
}

export function PageIntro({ eyebrow, title, text, action, tone = "blue" }: { eyebrow: string; title: string; text: string; action?: ReactNode; tone?: StickerTone }) {
  return (
    <div className="page-intro">
      <div><Sticker tone={tone}><Sparkles size={13} />{eyebrow}</Sticker><h1>{title}</h1><p>{text}</p></div>
      {action}
      {!action && <Squiggle className="intro-doodle" />}
    </div>
  );
}

/* Hand-drawn doodles (original artwork). Decorative only. */
export function Squiggle({ className = "", width = 120 }: { className?: string; width?: number }) {
  return (
    <svg className={`doodle ${className}`} width={width} height={width * 0.4} viewBox="0 0 120 48" fill="none" aria-hidden="true">
      <path d="M4 30c10-18 18-18 22 0s14 18 20 0 14-20 22-2 14 16 22-2 12-14 26-8" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}
export function Sparkle({ size = 26, className = "" }: { size?: number; className?: string }) {
  return (
    <svg className={`doodle ${className}`} width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M16 2c1.2 8 4 10.8 14 14-10 3.2-12.8 6-14 14-1.2-8-4-10.8-14-14 10-3.2 12.8-6 14-14Z" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}
export function CurlyArrow({ className = "" }: { className?: string }) {
  return (
    <svg className={`doodle ${className}`} width="58" height="40" viewBox="0 0 58 40" fill="none" aria-hidden="true">
      <path d="M4 8c8 18 22 22 30 14s-4-16-8-6 8 20 26 18" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="M46 26l7 8-10 3" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
export function Smiley({ size = 34, className = "" }: { size?: number; className?: string }) {
  return (
    <svg className={`doodle ${className}`} width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path d="M7 20c4 8 18 9 23-1" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="M12 11v3M24 10v3" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
    </svg>
  );
}

export function Empty({ text, icon }: { text: string; icon?: ReactNode }) {
  return <div className="empty-state"><div className="empty-symbol">{icon || <Library size={21} />}</div><p>{text}</p></div>;
}

export function StatusBadge({ status }: { status: string }) {
  const ok = status === "completed" || status === "Implemented";
  const bad = status === "failed" || status === "rejected";
  const label = status === "waiting_approval" ? "waiting for approval" : status;
  return <span className={ok ? "status-implemented" : bad ? "status-failed" : status === "waiting_approval" ? "status-waiting" : "status-planned"}>{label}</span>;
}
