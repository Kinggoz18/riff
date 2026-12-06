type SlashTone = "welcome" | "app";

export function Slashes({ tone = "welcome" }: { tone?: SlashTone }) {
  if (tone === "app") return null;
  return (
    <div className="slash-layer-under" aria-hidden="true" />
  );
}
