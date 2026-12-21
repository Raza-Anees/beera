// Small shadcn-style building blocks (written here, styled with Tailwind).
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import type { StageError } from "@beera/shared";

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

const button = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-xl text-[13px] font-semibold transition-[background,border-color,box-shadow,filter] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-soft cursor-pointer whitespace-nowrap",
  {
    variants: {
      variant: {
        primary: "bg-brand text-accent-ink font-display glow hover:brightness-110",
        secondary: "bg-panel border border-line-2 text-soft hover:border-accent-soft/50 hover:text-ink",
        ghost: "hover:bg-accent/10 text-muted hover:text-ink",
        danger: "border border-warn/45 text-warn bg-warn/5 hover:bg-warn/10",
      },
      size: { sm: "h-8 px-3", md: "h-10 px-4", lg: "h-12 px-6 text-[15px] rounded-2xl" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export function Button({ className, variant, size, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>) {
  return <button className={cn(button({ variant, size }), className)} {...p} />;
}

export function Card({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-3xl border border-line bg-panel", className)} {...p} />;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-3">
      <h2 className="font-display text-[16px] font-semibold text-ink">{children}</h2>
      {right}
    </div>
  );
}

const field = "w-full rounded-xl border border-line-2 bg-bg px-3 h-10 text-[13px] outline-none transition-colors focus:border-accent placeholder:text-dim/70";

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
      <span className="block text-[12px] font-medium text-dim mb-1.5">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-dim/70 mt-1">{hint}</span>}
    </label>
  );
}

const TONES = {
  queued: "bg-chip text-soft", waiting: "bg-chip text-dim", running: "bg-run/15 text-run",
  done: "bg-ok/15 text-accent-soft", failed: "bg-bad/15 text-bad", cancelled: "bg-chip text-dim", skipped: "bg-chip text-dim",
} as const;

export function StatusBadge({ status }: { status: keyof typeof TONES }) {
  return <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold capitalize", TONES[status])}>{status}</span>;
}

export function ErrorBox({ error }: { error: StageError | { message: string; hint?: string } | null | undefined }) {
  if (!error) return null;
  return (
    <div className="rounded-2xl border border-bad/40 bg-bad/10 px-4 py-3 text-[13px]">
      <div className="text-bad whitespace-pre-wrap">{error.message}</div>
      {error.hint && <div className="text-dim mt-1">What to do: {error.hint}</div>}
    </div>
  );
}

/** "Nothing here yet": Beera's small orb, the message, and an optional next step (a link or button). */
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-line-2 px-6 py-10 text-center">
      <div aria-hidden="true" className="orb shrink-0 opacity-80" style={{ width: 34, height: 34 }} />
      <div className="max-w-[460px] text-[13.5px] leading-relaxed text-muted">{children}</div>
      {action}
    </div>
  );
}

/** Beera's avatar. */
export function Orb({ size = 36, className }: { size?: number; className?: string }) {
  return <div aria-hidden="true" className={cn("orb breathe shrink-0", className)} style={{ width: size, height: size }} />;
}
