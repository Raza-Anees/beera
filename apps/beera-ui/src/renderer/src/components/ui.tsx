// Small shadcn-style building blocks (written here, styled with Tailwind).
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import type { StageError } from "@beera/shared";

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

/*
 * Beera's buttons: three kinds and two sizes, all pills, nothing else.
 *   primary   the one main action of an area (pink, glowing): Make, Approve, Write ideas
 *   secondary everything else (dark, outlined); danger is the same button with red words: Cancel, Send back
 *   quiet     small extras without a box: Hide, Show more, an icon
 * Picking one of a few (Story or Gameplay, Waiting or Approved) is <Tabs>, and picking from a side list is <PickItem>.
 */
const button = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-full font-semibold transition-[background,border-color,box-shadow,filter,color] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-soft cursor-pointer whitespace-nowrap no-underline",
  {
    variants: {
      variant: {
        primary: "bg-brand text-accent-ink font-display glow hover:brightness-110",
        secondary: "bg-panel border border-line-2 text-soft hover:border-accent-soft/50 hover:text-ink",
        danger: "bg-panel border border-line-2 text-bad hover:border-bad/60 hover:bg-bad/8",
        quiet: "text-muted hover:text-ink hover:bg-accent/8",
      },
      size: { sm: "h-8 px-3.5 text-[12.5px]", md: "h-10 px-5 text-[13.5px]" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);
export type ButtonLook = VariantProps<typeof button>;
/** The button look for a link (<a>) that does a button's job. */
export const buttonLook = (o: ButtonLook = {}, className?: string) => cn(button(o), className);

export function Button({ className, variant, size, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & ButtonLook) {
  return <button className={cn(button({ variant, size }), className)} {...p} />;
}

/** Pick one of a few. The chosen one is lit softly, so the pink main button stays the only loud thing. */
export function Tabs<K extends string>({ value, onChange, options, label, className }: {
  value: K; onChange: (k: K) => void; label: string; className?: string;
  options: readonly (readonly [K, ReactNode] | readonly [K, ReactNode, string])[];
}) {
  return (
    <div role="tablist" aria-label={label} className={cn("inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full border border-line bg-bg/70 p-1", className)}>
      {options.map(([k, text, help]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} title={help} onClick={() => onChange(k)}
          className={cn("h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-full px-4 text-[13px] transition-colors",
            value === k ? "bg-brand-soft font-semibold text-ink shadow-[inset_0_0_0_1px_rgb(255_140_198/0.35)]" : "text-muted hover:text-ink")}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** One row of a side list (a video, a game): the chosen row is lit the same way as a chosen tab. */
export function PickItem({ active, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean }) {
  return <button type="button" aria-current={active || undefined} className={cn("w-full cursor-pointer rounded-2xl text-left transition-colors",
    active ? "bg-brand-soft shadow-[inset_0_0_0_1px_rgb(255_140_198/0.28)]" : "hover:bg-panel-2", className)} {...p} />;
}

/** Every screen's width: the whole window up to 1600 px, centred, with the same side margins as the title. */
export const PAGE = "mx-auto w-full max-w-[1600px] px-4 sm:px-6 xl:px-10";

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
