/**
 * The brand: the FINEXPERT wordmark and, for tight spots, its "F" on its own.
 * Both are images with a transparent background (public/logo.png and
 * public/logo-mark.png), so they sit on the night and on the day theme alike.
 */
import { cn } from '@/lib/cn';

export function BrandLogo({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/logo.png"
      alt="FINEXPERT"
      width={1171}
      height={219}
      draggable={false}
      className={cn('h-7 w-auto shrink-0 select-none', className)}
    />
  );
}

export function BrandMark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/logo-mark.png"
      alt="FINEXPERT"
      width={128}
      height={128}
      draggable={false}
      className={cn('h-9 w-9 shrink-0 select-none', className)}
    />
  );
}
