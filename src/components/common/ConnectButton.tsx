import type { AnchorHTMLAttributes, ReactElement, ReactNode } from "react";

export interface ConnectButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  readonly href?: string;
  readonly variant?: "primary" | "secondary" | "minimal";
  readonly size?: "sm" | "md" | "lg";
  readonly icon?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}

/**
 * Clean, minimalistic 'Connect with Spotify' button routing directly to '/api/auth/login'.
 * Optimized for speed and clarity with purposeful hover states and strict typing.
 */
export function ConnectButton({
  href = "/api/auth/login",
  variant = "primary",
  size = "md",
  icon,
  children = "Connect with Spotify",
  className = "",
  ...rest
}: ConnectButtonProps): ReactElement {
  // Minimalist base styling
  const baseStyles =
    "inline-flex items-center justify-center font-medium tracking-tight transition-colors duration-150 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:pointer-events-none disabled:opacity-50 select-none";

  // Size variations
  const sizeStyles = {
    sm: "h-8 px-3 text-xs rounded-md gap-1.5",
    md: "h-10 px-4 text-sm rounded-md gap-2",
    lg: "h-12 px-6 text-sm sm:text-base rounded-md gap-2.5",
  }[size];

  // Variant styles
  const variantStyles = {
    primary:
      "bg-[#1DB954] text-black hover:bg-[#1ed760] active:bg-[#1aa34a] font-semibold shadow-sm",
    secondary:
      "bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white border border-zinc-800/80 active:bg-zinc-900",
    minimal:
      "bg-transparent text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900/50 border border-transparent hover:border-zinc-800/80",
  }[variant];

  // Clean Spotify icon
  const defaultIcon = (
    <svg
      className={size === "sm" ? "h-3.5 w-3.5" : size === "md" ? "h-4 w-4" : "h-4.5 w-4.5"}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.72 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
    </svg>
  );

  return (
    <a
      href={href}
      className={`${baseStyles} ${sizeStyles} ${variantStyles} ${className}`}
      {...rest}
    >
      {icon !== null ? (icon ?? defaultIcon) : null}
      <span>{children}</span>
    </a>
  );
}
