import Link from "next/link";
import type { ReactNode, MouseEventHandler, KeyboardEventHandler } from "react";

export function Card({ picture, name, label, meta, selected, onClick, onKeyDown, menu, overlay, aspect = "16 / 9", className = "", href, expanded }: { picture: ReactNode; name: string; label?: string; meta?: ReactNode; selected?: boolean; onClick?: MouseEventHandler<HTMLButtonElement>; onKeyDown?: KeyboardEventHandler<HTMLButtonElement>; menu?: ReactNode; overlay?: ReactNode; aspect?: string; className?: string; href?: string; /** For a card that opens a group in place. */ expanded?: boolean }) {
  const content = <div className="kit-card-meta"><span>{name}</span>{meta}</div>;
  if (href) return <article className={`kit-card ${className}`}>
    <Link prefetch={false} href={href} className="kit-card-link">
      <div className="kit-card-picture" style={{ aspectRatio: aspect }}>{picture}</div>
      {content}
    </Link>
  </article>;
  return <article className={`kit-card ${className}`} data-selected={selected || undefined}>
    <div className="kit-card-picture" style={{ aspectRatio: aspect }}><button type="button" className="kit-card-select" aria-label={label ?? name} title={label ?? name} aria-pressed={expanded === undefined ? selected : undefined} aria-expanded={expanded} onClick={onClick} onKeyDown={onKeyDown}>{picture}</button>{overlay}{menu ? <div className="kit-card-menu">{menu}</div> : null}</div>
    {content}
  </article>;
}
