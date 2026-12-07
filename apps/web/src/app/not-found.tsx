import Link from "next/link";
import { WelcomeFrame } from "@/ui/welcome-frame";
import { Wordmark } from "@/ui/wordmark";

export default function NotFound() {
  return (
    <WelcomeFrame label="Page not found" bare>
      <Wordmark />
      <h1 className="setup-question">That page is not here</h1>
      <Link href="/" className="btn-primary cut label inline-flex min-h-11 items-center px-6">Go home</Link>
    </WelcomeFrame>
  );
}
