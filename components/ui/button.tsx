import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold transition-colors disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none",
  {
    variants: {
      variant: {
        primary:
          "rounded-full bg-[#0a84ff] text-white shadow-[0_6px_20px_-8px_rgba(10,132,255,0.85)] hover:bg-[#2693ff] active:bg-[#0071e3]",
        secondary:
          "rounded-full bg-[#24242b] text-[#f5f5f7] border border-white/10 hover:bg-[#2d2d36] hover:border-white/16",
        ghost:
          "rounded-xl text-[#a1a1aa] hover:bg-white/[0.06] hover:text-[#f5f5f7]",
        danger:
          "rounded-full bg-[#ff453a]/15 text-[#ff6961] border border-[#ff453a]/30 hover:bg-[#ff453a]/25 hover:text-white",
        dangerSolid:
          "rounded-full bg-[#ff453a] text-white hover:bg-[#ff5e54] active:bg-[#e5382e]",
      },
      size: {
        sm: "h-8 px-3.5 text-xs tracking-wide",
        md: "h-10 px-5 text-sm",
        lg: "h-11 px-6 text-sm",
        icon: "h-9 w-9 rounded-full p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";
