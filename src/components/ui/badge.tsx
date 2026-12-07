import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";
import { DANGER_BADGE } from "@/lib/badge-tone";
import { STATUS_COLORS, STATUS_TEXT, STATUS_TINT } from "@/lib/status-colors";

const badgeVariants = cva(
  "inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground shadow hover:bg-primary/80",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          `border-transparent ${DANGER_BADGE}`,
        outline: "text-foreground",
        success: "border-transparent",
        warning: "border-transparent",
        occupied: "border-status-occupied/20 bg-status-occupied-soft text-status-occupied",
        attention: "border-destructive/20 text-destructive",
        white: "border-border bg-white text-muted-foreground",
        neutral: "border-border bg-secondary text-muted-foreground",
        sale: "border-transparent",
        pending: "",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

const BADGE_STYLES = {
  success: { backgroundColor: STATUS_TINT.green, color: STATUS_TEXT.green, borderColor: STATUS_COLORS.green },
  warning: { backgroundColor: STATUS_TINT.yellow, color: STATUS_TEXT.yellow, borderColor: STATUS_COLORS.yellow },
  pending: { backgroundColor: `color-mix(in srgb, ${STATUS_COLORS.yellowSoft} 35%, transparent)`, color: STATUS_TEXT.yellow, borderColor: STATUS_COLORS.yellowSoft },
  sale: { backgroundColor: STATUS_TINT.blue, color: STATUS_TEXT.blue, borderColor: STATUS_COLORS.blue },
  attention: { backgroundColor: STATUS_TINT.red },
} as const satisfies Record<string, React.CSSProperties>;

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, style, ...props }: BadgeProps) {
  const statusStyle = variant && variant in BADGE_STYLES ? BADGE_STYLES[variant as keyof typeof BADGE_STYLES] : undefined;
  return <div className={cn(badgeVariants({ variant }), className)} style={{ ...statusStyle, ...style }} {...props} />;
}

export { Badge, badgeVariants };
