import type { ReactNode } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";

// The steps of /scraper-guide (a server component; no client JS).

export const REPO_URL = "https://github.com/TrueRaho/nhdb";
export const GUIDE_URL = `${REPO_URL}/blob/main/SCRAPER.md`;
// Render's deploy button: opens a Blueprint from the repo's render.yaml.
export const RENDER_DEPLOY_URL = `https://render.com/deploy?repo=${REPO_URL}`;

const FOCUS_RING = "outline-hidden focus-visible:ring-2 focus-visible:ring-nh-accent focus-visible:ring-offset-2 focus-visible:ring-offset-nh-bg";
const LINK = `text-nh-accent underline underline-offset-2 ${FOCUS_RING}`;

export function ScraperGuide() {
  return (
    <article className="flex flex-col gap-8 text-sm leading-relaxed text-nh-text-2">
      <header className="flex flex-col gap-2">
        <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-nh-text-1">Set up a scraper host</h2>
        <p className="max-w-xl text-pretty">
          nhdb does not read gallery pages itself: your own scraper host does, and the app saves what it sends back.
          Run one of the two below — or both, and put the faster one first on{" "}
          <Link href="/account" prefetch={false} className={LINK}>Account</Link>.
        </p>
      </header>

      <Option title="On your computer" note="fastest: a home connection passes most site checks without a browser">
        <Steps>
        <Step>Install Node.js, pnpm and <a href="https://ngrok.com/download" target="_blank" rel="noopener noreferrer" className={LINK}>ngrok</a>, and connect ngrok to its free account (<Code>ngrok config add-authtoken …</Code>).</Step>
        <Step>Get the code: <Code>git clone {REPO_URL}</Code>, then <Code>pnpm install</Code> in that folder.</Step>
        <Step>Create <Code>.env</Code> there with a long random secret, for example <Code>SCRAPER_SECRET=</Code> followed by the output of <Code>openssl rand -hex 32</Code>.</Step>
        <Step>Run <Code>pnpm scraper</Code>. ngrok shows a <em>Forwarding</em> address starting with <Code>https://</Code> — that is your host&apos;s URL.</Step>
        <Step>On <Link href="/account" prefetch={false} className={LINK}>Account → Scraper hosts</Link>, paste the URL and the same secret, then save.</Step>
        </Steps>
        <Note>
          The free ngrok address changes on every start unless you reserve a domain (set <Code>NGROK_DOMAIN</Code>); update the
          saved URL when it does. The host works only while your computer is on.
        </Note>
      </Option>

      <Option title="On Render" note="always on, but slower: it opens a browser for most pages">
        <Steps>
        <Step>
          <a
            href={RENDER_DEPLOY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg bg-nh-accent px-3.5 font-display text-sm font-bold text-white hover:opacity-90 ${FOCUS_RING}`}
          >
            Deploy to Render <ExternalLink aria-hidden className="size-3.5" />
          </a>{" "}
          — Render reads the repository&apos;s <Code>render.yaml</Code>. Enter a long random <Code>SCRAPER_SECRET</Code> when it asks.
        </Step>
        <Step>When the deploy finishes, copy the service address (<Code>https://….onrender.com</Code>).</Step>
        <Step>On <Link href="/account" prefetch={false} className={LINK}>Account → Scraper hosts</Link>, paste it with the same secret, then save.</Step>
        </Steps>
        <Note>
          A free Render service sleeps when idle; the first title after a pause can time out while it wakes. Retry it a minute later.
        </Note>
      </Option>

      <p className="border-t border-nh-border pt-6">
        How hosts are tried, what they are sent, and the limits:{" "}
        <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
          the full guide, SCRAPER.md <ExternalLink aria-hidden className="inline size-3" />
        </a>
      </p>
    </article>
  );
}

function Option({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-nh-border bg-nh-surface p-5">
      <h3 className="flex flex-wrap items-baseline gap-x-2.5 font-display text-lg font-bold text-nh-text-1">
        {title}
        <span className="font-mono text-[11px] font-normal tracking-wide text-nh-text-3">{note}</span>
      </h3>
      {children}
    </section>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="flex list-decimal flex-col gap-2.5 pl-5 marker:font-mono marker:text-nh-text-3">{children}</ol>;
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-nh-text-3">{children}</p>;
}

function Step({ children }: { children: ReactNode }) {
  return <li className="pl-1 text-pretty">{children}</li>;
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-nh-pill px-1 py-0.5 font-mono text-[12px] text-nh-text-1 break-words">{children}</code>;
}
