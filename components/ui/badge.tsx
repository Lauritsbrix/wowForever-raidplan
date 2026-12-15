import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide",
  {
    variants: {
      variant: {
        neutral: "border-white/10 bg-white/[0.05] text-[#a1a1aa]",
        owner: "border-[#9d6bff]/35 bg-[#9d6bff]/15 text-[#c7a8ff]",
        admin: "border-[#0a84ff]/35 bg-[#0a84ff]/15 text-[#64b5ff]",
        officer: "border-[#ff9f0a]/35 bg-[#ff9f0a]/15 text-[#ffc266]",
        raider: "border-white/10 bg-white/[0.06] text-[#d4d4dc]",
        success: "border-[#30d158]/35 bg-[#30d158]/15 text-[#5ee17d]",
        warning: "border-[#ff9f0a]/35 bg-[#ff9f0a]/15 text-[#ffc266]",
        danger: "border-[#ff453a]/35 bg-[#ff453a]/15 text-[#ff7b72]",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
