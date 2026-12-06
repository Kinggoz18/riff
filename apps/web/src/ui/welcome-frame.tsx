import type { ReactNode } from "react";
import { AppFrame, Canvas, Workspace } from "./kit";
import { Slashes } from "./slashes";

export function WelcomeFrame({ label, children, bare = false }: { label: string; children: ReactNode; bare?: boolean }) {
  return (
    <AppFrame tool="welcome" inspector={false} underlay={<Slashes />}>
      <Workspace className="welcome-workspace">
        <Canvas label={label} className="welcome-canvas">
          <div className={bare ? "welcome-card welcome-bare" : "welcome-card"}>{children}</div>
        </Canvas>
      </Workspace>
    </AppFrame>
  );
}
