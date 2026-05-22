import React from 'react';
import { cn } from '../../lib/utils';

export type MatrixInputProps = React.ComponentPropsWithRef<'input'> & {
  className?: string;
};

export function MatrixInput({ className, ...props }: MatrixInputProps) {
  return (
    <div className="relative w-full">
      <input
        className={cn(
          "w-full bg-cyber-dark/40 border border-cyber-electric/30 rounded-xl px-4 py-3 text-white placeholder:text-cyber-electric/50 focus:outline-none focus:ring-2 focus:ring-cyber-neon/50 transition-all font-medium font-mono tracking-widest",
          className
        )}
        {...props}
      />
    </div>
  );
}
