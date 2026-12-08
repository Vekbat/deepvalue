"use client";

import { radioKeys } from "./radioKeys";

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
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-control border border-field-border p-0.5">
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={radioKeys(index, options.length, (next) => onChange(options[next]!.value))}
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
