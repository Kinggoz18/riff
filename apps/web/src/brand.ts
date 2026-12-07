import type { Brand, Capabilities } from "@riff/core";
import { deploymentFor, recordPriceUnit, recordProviderNames, REPORT_REPOSITORY_URL } from "@riff/core";

/** Which build this is, fixed at build time (`next.config.ts`). Screens read its fields, never its name. */
export const deployment = deploymentFor(process.env.RIFF_DEPLOYMENT);
// Errors raised on the server name a provider only where this build does (`deployment.providerNames`).
recordProviderNames(deployment);
// Work is priced in its unit (`deployment.prices`): dollars in the free app, credits online.
recordPriceUnit(deployment);

export const capabilities: Capabilities = {
  storageKinds: ["local", "s3"],
  recast: true,
  extraVideoProvider: false,
  usageLedger: true,
};

export const brand: Brand = {
  name: "Riff",
  logo: { src: "/art/logo-riff.webp", src2x: "/art/logo-riff@2x.webp", ink: { src: "/art/logo-riff-ink.webp", src2x: "/art/logo-riff-ink@2x.webp" }, width: 126, height: 43, alt: "Riff" },
  legal: { terms: "https://riffstudioai.com/terms", privacy: "https://riffstudioai.com/privacy" },
  help: { issues: `${REPORT_REPOSITORY_URL}/issues`, contact: "https://riffstudioai.com/contact", guide: "https://riffstudioai.com/guide" },
};
