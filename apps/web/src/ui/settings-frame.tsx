"use client";

import type { ReactNode } from "react";
import { AppShell } from "./app-shell";
import { Canvas, CanvasHeader, Workspace } from "./kit";
import { SettingsNav, SettingsSectionPicker } from "./settings-nav";
import { SettingsSnapshotProvider } from "./settings-state";

export function SettingsFrame({ children }: { children: ReactNode }) {
  return (
    <AppShell current="settings">
      <Workspace className="settings-workspace">
        <CanvasHeader title="Settings" actions={<SettingsSectionPicker />}><span aria-hidden="true">Settings</span></CanvasHeader>
        <Canvas label="Settings canvas">
          <div className="settings-regions">
            <SettingsNav />
            <div className="settings-form">
              <SettingsSnapshotProvider>{children}</SettingsSnapshotProvider>
            </div>
          </div>
        </Canvas>
      </Workspace>
    </AppShell>
  );
}
