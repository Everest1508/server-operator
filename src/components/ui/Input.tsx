import * as React from 'react';
import { cn } from '@/lib/utils';

// befui field styling on Serop tokens (border-border instead of befui's border-input, which is a translucent fill here).
export const fieldClass =
  'w-full rounded-md border border-border bg-input text-foreground outline-none placeholder:text-text-muted hover:border-text-muted/60 focus:border-accent focus:ring-1 focus:ring-accent disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-destructive';

const SIZES = { sm: 'h-[24px] px-2 text-xs', md: 'h-[26px] px-2 text-xs' };

interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: keyof typeof SIZES;
  leftIcon?: React.ReactNode;
  rightSlot?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { size = 'md', className, leftIcon, rightSlot, ...props },
  ref,
) {
  const input = (
    <input ref={ref} spellCheck={false} className={cn(fieldClass, SIZES[size], leftIcon && 'pl-7', rightSlot && 'pr-12', className)} {...props} />
  );
  if (!leftIcon && !rightSlot) return input;
  return (
    <div className="relative flex items-center">
      {leftIcon && <span className="pointer-events-none absolute left-2 text-muted-foreground [&_svg]:size-3.5">{leftIcon}</span>}
      {input}
      {rightSlot && <span className="absolute right-2 flex items-center">{rightSlot}</span>}
    </div>
  );
});
