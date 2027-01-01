import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

// befui button. `solid`/`subtle`/`danger` are the legacy Serop names, kept so existing call sites don't change.
export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-medium cursor-pointer transition-colors duration-100 disabled:pointer-events-none disabled:opacity-45 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        // One per view at most: the action the view is for.
        primary: 'bg-primary text-primary-foreground hover:brightness-110 disabled:bg-bg-tertiary disabled:text-text-secondary',
        secondary: 'border-border bg-bg-tertiary text-foreground hover:border-text-muted',
        outline: 'border-border bg-bg-tertiary text-foreground hover:border-text-muted',
        ghost: 'text-muted-foreground hover:bg-bg-tertiary hover:text-foreground',
        destructive: 'bg-(--danger-fill) text-white hover:brightness-110',
        soft: 'border-border bg-bg-tertiary text-accent hover:border-accent',
        softDestructive: 'border-border bg-bg-tertiary text-destructive hover:border-destructive',
        link: 'h-auto border-0 p-0 text-accent hover:underline underline-offset-4',
        solid: 'bg-primary text-primary-foreground hover:brightness-110 disabled:bg-bg-tertiary disabled:text-text-secondary',
        subtle: 'border-border bg-bg-tertiary text-accent hover:border-accent',
        danger: 'border-border bg-bg-tertiary text-destructive hover:border-destructive',
      },
      // Fixed heights, the same as text fields and dropdowns, so a row of controls lines up.
      size: {
        sm: 'h-[24px] px-2 text-xs',
        md: 'h-[26px] px-2.5 text-xs',
        lg: 'h-[30px] px-4 text-[13px]',
        icon: 'size-[24px]',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>['variant']>;
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>['size']>;

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'solid', size, asChild, loading, children, disabled, type = 'button', ...props },
  ref,
) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      ref={ref}
      {...(asChild ? {} : { type })}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      {...props}
    >
      {asChild ? children : (<>{loading && <Loader2 size={14} className="animate-spin" />}{children}</>)}
    </Comp>
  );
});
