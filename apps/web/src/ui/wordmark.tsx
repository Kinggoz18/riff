import { brand } from "@/brand";

/**
 * Riff's wordmark: silver on a dark page, dark ink on a light one. The theme's CSS says which is shown (`schemeCss`), so it
 * follows Light, Dark and System with no script; both load lazily, so only the one on screen is fetched.
 */
export function Wordmark({ width, height, className }: { width?: number; height?: number; className?: string }) {
  const { logo } = brand;
  const size = { width: width ?? logo.width, height: height ?? logo.height };
  return (
    <>
      <img src={logo.src} srcSet={`${logo.src} 1x, ${logo.src2x} 2x`} alt={logo.alt} {...size} loading="lazy" decoding="async" className={["wordmark-silver", className].filter(Boolean).join(" ")} />
      <img src={logo.ink.src} srcSet={`${logo.ink.src} 1x, ${logo.ink.src2x} 2x`} alt={logo.alt} {...size} loading="lazy" decoding="async" className={["wordmark-ink", className].filter(Boolean).join(" ")} />
    </>
  );
}
