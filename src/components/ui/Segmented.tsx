"use client";

interface SegmentedProps<T extends string> {
  /** What the choice is, for assistive technology. */
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
}

/** A choice between a few mutually exclusive options, all visible at once. */
export function Segmented<T extends string>({ label, value, onChange, options }: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-control border border-rule-strong p-0.5">
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => onChange(option.value)}
            className={`h-6.5 rounded-[1px] px-2.5 ${
              checked ? "bg-ink font-semibold text-paper" : "text-ink-2 hover:bg-panel-strong hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
