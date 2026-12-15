import * as React from "react";
import { cn } from "@/lib/utils";

export interface StepperItem {
  label: string;
  state: "complete" | "current" | "upcoming";
}

export function StatusStepper({
  steps,
  className,
}: {
  steps: StepperItem[];
  className?: string;
}) {
  return (
    <div className={cn("w-full", className)}>
      <div className="flex items-center">
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          const dotColor =
            step.state === "complete"
              ? "bg-[#30d158] shadow-[0_0_0_4px_rgba(48,209,88,0.14)]"
              : step.state === "current"
                ? "bg-[#ff9f0a] shadow-[0_0_0_4px_rgba(255,159,10,0.16)]"
                : "bg-white/20";
          const lineColor =
            step.state === "complete"
              ? "bg-gradient-to-r from-[#30d158] to-[#ff9f0a]"
              : "bg-white/10";

          return (
            <React.Fragment key={step.label}>
              <div className="flex flex-col items-center">
                <span
                  aria-hidden="true"
                  className={cn("h-2.5 w-2.5 rounded-full transition-colors", dotColor)}
                />
              </div>
              {!isLast ? (
                <div
                  aria-hidden="true"
                  className={cn("mx-1.5 h-[2px] flex-1 rounded-full", lineColor)}
                />
              ) : null}
            </React.Fragment>
          );
        })}
      </div>

      <div className="mt-2.5 grid gap-1 text-[11px]" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((step, index) => (
          <span
            key={step.label}
            className={cn(
              "truncate",
              index === 0
                ? "text-left"
                : index === steps.length - 1
                  ? "text-right"
                  : "text-center",
              step.state === "current"
                ? "font-medium text-[#f5f5f7]"
                : step.state === "complete"
                  ? "text-[#a1a1aa]"
                  : "text-[#6e6e76]",
            )}
          >
            {step.label}
          </span>
        ))}
      </div>
    </div>
  );
}
