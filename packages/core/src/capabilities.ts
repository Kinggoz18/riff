/** What the UI may show. Panels for capabilities that are false or absent are not rendered at all. */
export interface Capabilities {
  storageKinds: Array<"local" | "s3">;
  /** Recast screen and the Recast entry in the rail. */
  recast: boolean;
  /** Extra Advanced key fields. Stays off; Recast uses the same token as every other role. */
  extraVideoProvider: boolean;
  /** The Usage screen. The running total in the header is always shown. */
  usageLedger: boolean;
}

/** Name and logo shown by the app. Colors come from the CSS tokens, not from here. */
export interface Brand {
  name: string;
  /** `ink` is the same wordmark in dark ink, drawn where the theme is light. */
  logo: { src: string; src2x: string; ink: { src: string; src2x: string }; width: number; height: number; alt: string };
  /** The service's Terms and Privacy Policy, which people accept where they make an account. */
  legal: { terms: string; privacy: string };
  /**
   * Where help is in the open: the public issues and the website's contact page (for a deployment without a support
   * inbox), and the website's Guide, which a visitor can read without signing in.
   */
  help: { issues: string; contact: string; guide: string };
}
