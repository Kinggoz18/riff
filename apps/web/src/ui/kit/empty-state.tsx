import type { ReactNode } from "react";

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="kit-empty"><p>{children}</p>{action}</div>;
}
