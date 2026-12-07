import type { ReactNode } from "react";
import "./Slider.css";

export interface SliderOption<T extends string> {
  value: T;
  label: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
}

export interface SliderProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: readonly SliderOption<T>[];
  ariaLabel?: string;
  className?: string;
  orientation?: "horizontal" | "vertical";
}

export function Slider<T extends string>({ value, onChange, options, ariaLabel, className, orientation = "horizontal" }: SliderProps<T>) {
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const isVertical = orientation === "vertical";
  const rootClassName = ["slider", isVertical ? "slider-vertical" : "", className ?? ""].filter(Boolean).join(" ");

  return (
    <div className={rootClassName} role="group" aria-label={ariaLabel} aria-orientation={orientation}>
      <span
        className="slider-thumb"
        aria-hidden="true"
        style={
          isVertical
            ? {
                height: `calc((100% - 6px) / ${options.length})`,
                transform: `translateY(${activeIndex * 100}%)`,
              }
            : {
                width: `calc((100% - 6px) / ${options.length})`,
                transform: `translateX(${activeIndex * 100}%)`,
              }
        }
      />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          aria-label={option.ariaLabel}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
