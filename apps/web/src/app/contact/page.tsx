import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { BOT_PASS_COOKIE, SESSION_COOKIE } from "@riff/core";
import { contactOptions } from "@/composition";
import { ContactForm } from "@/ui/contact-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Contact us · Riff" };

/** Open to visitors and people signed in, where there is a support inbox; the proxy answers 404 for it in the free app. */
export default async function ContactPage() {
  const jar = await cookies();
  const options = await contactOptions(jar.get(SESSION_COOKIE)?.value ?? null, jar.get(BOT_PASS_COOKIE)?.value ?? null);
  if (!options) notFound();
  return <ContactForm email={options.email} botCheck={options.botCheck} signedIn={options.email !== null} />;
}
