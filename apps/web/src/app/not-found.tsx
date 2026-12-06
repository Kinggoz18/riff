import Link from "next/link";
import { brand } from "@/brand";
import { WelcomeFrame } from "@/ui/welcome-frame";

export default function NotFound() {
  const { logo } = brand;
  return (
    <WelcomeFrame label="Page not found" bare>
      <img src={logo.src} srcSet={`${logo.src} 1x, ${logo.src2x} 2x`} width={logo.width} height={logo.height} alt={logo.alt} />
      <h1 className="setup-question">That page is not here</h1>
      <Link href="/" className="btn-primary cut label inline-flex min-h-11 items-center px-6">Go home</Link>
    </WelcomeFrame>
  );
}
