import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { type SeasonConfig, getTeamColor } from "../lib/seasons";

export function BrandMark({
  season,
  isDark,
  size = 16,
}: {
  season: SeasonConfig;
  isDark: boolean;
  size?: number;
}) {
  const logoColorA = season.teams[0] ? getTeamColor(season.teams[0].id, isDark, season) : "#f97316";
  const logoColorB = season.teams[1]
    ? getTeamColor(season.teams[1].id, isDark, season)
    : season.teams.length === 1
      ? isDark
        ? "#a1a1aa"
        : "#71717a"
      : "#3b82f6";

  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className="shrink-0" aria-hidden="true">
      <path d="M3 15L9 5" stroke={logoColorA} strokeWidth="3.4" />
      <path d="M11 15L17 5" stroke={logoColorB} strokeWidth="3.4" />
    </svg>
  );
}

export function Select({
  value,
  onChange,
  options,
  ariaLabel,
  dotColor,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  ariaLabel: string;
  dotColor?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selected = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`relative inline-flex ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-[32px] w-full items-center justify-between gap-2 rounded-[3px] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs font-semibold text-[var(--text)] transition-colors hover:border-[var(--border-strong)] focus:border-[var(--border-strong)] focus:outline-none"
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {dotColor && (
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: dotColor }}
            />
          )}
          <span className="truncate">{selected?.label ?? ""}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={ariaLabel}
          className="absolute right-0 top-[calc(100%+4px)] z-50 max-h-64 min-w-[160px] w-full overflow-y-auto rounded-[4px] border border-[var(--border-strong)] bg-[var(--surface)] p-1 shadow-xl"
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={active}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-[2px] px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--text)] font-semibold text-[var(--bg)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <Check className="h-3 w-3 shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="inline-flex overflow-hidden rounded-[3px] border border-[var(--border)] bg-[var(--bg)]">
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`whitespace-nowrap px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
              idx > 0 ? "border-l border-[var(--border)]" : ""
            } ${
              active
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex items-center justify-center rounded-[4px] border border-dashed border-[var(--border-strong)] bg-[var(--surface)] px-6 py-10 text-sm text-[var(--text-muted)]">
      {message}
    </div>
  );
}
