// Small shadcn-style building blocks (written here, styled with Tailwind).
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import type { StageError } from "@beera/shared";

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

const button = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-md text-[13px] font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-accent cursor-pointer whitespace-nowrap",
  {
    variants: {
      variant: {
        primary: "bg-accent text-accent-ink hover:bg-yellow-300",
        secondary: "bg-panel-2 border border-line hover:border-dim",
        ghost: "hover:bg-panel-2 text-dim hover:text-ink",
        danger: "border border-bad/40 text-bad hover:bg-bad/10",
      },
      size: { sm: "h-7 px-2.5", md: "h-8 px-3.5" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export function Button({ className, variant, size, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>) {
  return <button className={cn(button({ variant, size }), className)} {...p} />;
}

export function Card({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-lg border border-line bg-panel", className)} {...p} />;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-dim">{children}</h2>
      {right}
    </div>
  );
}

const field = "w-full rounded-md border border-line bg-bg px-2.5 h-8 text-[13px] outline-none focus:border-accent/70 placeholder:text-dim/60";

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(field, className)} {...p} />;
}

export function Select({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(field, "pr-6", className)} {...p} />;
}

export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(field, "h-auto py-2 leading-relaxed", className)} {...p} />;
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="block text-[12px] text-dim mb-1">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-dim/70 mt-1">{hint}</span>}
    </label>
  );
}

const TONES = {
  queued: "bg-wait/60 text-ink", waiting: "bg-wait/40 text-dim", running: "bg-run/15 text-run",
  done: "bg-ok/15 text-ok", failed: "bg-bad/15 text-bad", cancelled: "bg-wait/50 text-dim", skipped: "bg-wait/40 text-dim",
} as const;

export function StatusBadge({ status }: { status: keyof typeof TONES }) {
  return <span className={cn("inline-flex h-5 items-center rounded px-1.5 text-[11px] font-semibold uppercase tracking-wide", TONES[status])}>{status}</span>;
}

export function ErrorBox({ error }: { error: StageError | { message: string; hint?: string } | null | undefined }) {
  if (!error) return null;
  return (
    <div className="rounded-md border border-bad/40 bg-bad/10 px-3 py-2 text-[13px]">
      <div className="text-bad whitespace-pre-wrap">{error.message}</div>
      {error.hint && <div className="text-dim mt-1">What to do: {error.hint}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-dim">{children}</div>;
}
