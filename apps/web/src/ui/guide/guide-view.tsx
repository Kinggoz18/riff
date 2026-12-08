"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { GUIDE_GROUPS, GUIDE_TOPICS, topicHref, type GuideSection, type GuideTopic } from "@/help/guide";
import { matchesGuideQuery } from "@/help/guide-search";
import { Canvas, CanvasHeader, EmptyState, Workspace } from "@/ui/kit";
import { Select } from "@/ui/select";
import { brand, deployment } from "@/brand";

const FENCE = /^```(\w*)\n([\s\S]*?)\n```$/;
const JSON_TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],:]/g;

/** Formatted JSON with keys, strings, numbers and literals told apart. */
function highlightJson(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(JSON_TOKEN)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    const [token, str, colon, literal] = match;
    const tone = str ? (colon ? "text-hot" : "text-volt") : literal ? "text-amber" : /^[{}[\],:]$/.test(token) ? "text-muted" : "text-peach";
    parts.push(str && colon ? <span key={at}><span className={tone}>{str}</span><span className="text-muted">{colon}</span></span> : <span key={at} className={tone}>{token}</span>);
    last = at + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function CodeBlock({ language, text }: { language: string; text: string }) {
  return (
    <pre className="guide-code" aria-label={language ? `${language} example` : "Code example"} tabIndex={0}>
      <code>{language === "json" ? highlightJson(text) : text}</code>
    </pre>
  );
}

function groupedTopics(): Array<{ label: string; topics: GuideTopic[] }> {
  const byId = new Map(GUIDE_TOPICS.map(row => [row.id, row]));
  const groups = GUIDE_GROUPS.map(group => ({ label: group.label, topics: group.ids.flatMap(id => (byId.has(id) ? [byId.get(id)!] : [])) }));
  const placed = new Set(GUIDE_GROUPS.flatMap(group => group.ids));
  const rest = GUIDE_TOPICS.filter(row => !placed.has(row.id));
  return [...groups, ...(rest.length ? [{ label: "More", topics: rest }] : [])].filter(group => group.topics.length);
}

const SETTINGS_PAGES: Record<string, string> = { Keys: "/settings/keys", Storage: "/settings/storage", Models: "/settings/models", Quality: "/settings/quality", Budget: "/settings/budget", Extensions: "/settings/extensions", Advanced: "/settings/advanced" };
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// "Pricing, in this guide" and "Settings, Models" become links, so the text leads somewhere instead of naming a place to find.
const TOPIC_BY_TITLE = new Map(GUIDE_TOPICS.map(row => [row.title, row]));
const LINKS = new RegExp(`(${[...TOPIC_BY_TITLE.keys()].sort((x, y) => y.length - x.length).map(escapeRe).join("|")})(?=, in this guide)|Settings, (${Object.keys(SETTINGS_PAGES).join("|")})\\b`, "g");

function linked(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(LINKS)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    const topic = match[1] ? TOPIC_BY_TITLE.get(match[1]) : undefined;
    const href = topic ? topicHref(topic.id) : SETTINGS_PAGES[match[2] ?? ""];
    parts.push(href ? <Link key={at} href={href} className="guide-inline">{match[0]}</Link> : match[0]);
    last = at + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** "Name: what it is" when the name is short and is not itself a sentence. */
function term(line: string): { name: string; what: string } | null {
  const at = line.indexOf(": ");
  if (at < 1 || at > 44) return null;
  const name = line.slice(0, at);
  if (/[.!?] /.test(name) || name.split(" ").length > 6) return null;
  return { name, what: line.slice(at + 2) };
}

/** The body as blocks: code, runs of "name: what it is" lines as a list that can be scanned, and the rest as paragraphs. */
function Body({ lines }: { lines: string[] }) {
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) { blocks.push(<CodeBlock key={i} language={fence[1] ?? ""} text={fence[2] ?? ""} />); continue; }
    const run: Array<{ name: string; what: string }> = [];
    for (let j = i; j < lines.length; j++) {
      const row = FENCE.test(lines[j]!) ? null : term(lines[j]!);
      if (!row) break;
      run.push(row);
    }
    if (run.length >= 2) {
      blocks.push(<dl key={i} className="guide-terms">{run.map(row => <div key={row.name}><dt>{row.name}</dt><dd>{linked(row.what)}</dd></div>)}</dl>);
      i += run.length - 1;
      continue;
    }
    blocks.push(<p key={i}>{linked(line)}</p>);
  }
  return <div className="guide-body">{blocks}</div>;
}

function SectionBlock({ section, anchor = false }: { section: GuideSection; anchor?: boolean }) {
  return (
    <article id={anchor ? section.id : undefined} className="guide-article" data-guide-section={section.id}>
      <h2>{section.title}</h2>
      <p className="guide-lead">{linked(section.summary)}</p>
      <Body lines={section.body} />
      {section.image ? (
        <figure className="guide-figure-frame">
          <img src={section.image.src} alt={section.image.alt} className="guide-figure" width={1440} height={900} loading="lazy" decoding="async" />
          <figcaption aria-hidden="true">{section.image.alt}</figcaption>
        </figure>
      ) : null}
      {section.related && section.related.length > 0 ? (
        <ul className="guide-links">
          {section.related.map((link) => (
            <li key={link.href}>
              <Link href={link.href} className="guide-link">
                {link.label}<span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

export function GuideView({ topic }: { topic: GuideTopic }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const reading = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => matchesGuideQuery(query), [query]);
  const groups = useMemo(() => groupedTopics(), []);
  const searching = query.trim().length > 0;
  const index = GUIDE_TOPICS.findIndex(row => row.id === topic.id);
  const before = index > 0 ? GUIDE_TOPICS[index - 1]! : null;
  const after = index >= 0 && index < GUIDE_TOPICS.length - 1 ? GUIDE_TOPICS[index + 1]! : null;

  function changeQuery(value: string) {
    setQuery(value);
    reading.current?.closest(".kit-canvas")?.scrollTo({ top: 0 });
  }

  useEffect(() => {
    const id = window.location.hash.slice(1);
    // An old link to the bucket steps opens their own topic, where this deployment has it.
    if (id === "bucket" && topic.id === "start" && GUIDE_TOPICS.some(row => row.id === "r2")) router.replace("/guide/r2#bucket");
    else if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
    else reading.current?.closest(".kit-canvas")?.scrollTo({ top: 0 });
  }, [topic.id, router]);

  // Which section is being read, for the list beside the text: the last one whose heading has passed the upper third of the page.
  useEffect(() => {
    if (searching) return;
    const root = reading.current?.closest<HTMLElement>(".kit-canvas") ?? null;
    if (!root) return;
    let frame = 0;
    const mark = () => {
      frame = 0;
      const line = root.getBoundingClientRect().top + root.clientHeight * 0.35;
      let found: string | null = null;
      for (const node of reading.current?.querySelectorAll<HTMLElement>("[data-guide-section]") ?? []) {
        if (node.getBoundingClientRect().top <= line) found = node.dataset.guideSection ?? null;
      }
      // At the very end of the page the last section may never reach the line; it is the one being read.
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2) found = topic.sections[topic.sections.length - 1]?.id ?? found;
      setCurrent(found ?? topic.sections[0]?.id ?? null);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(mark); };
    mark();
    root.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => { root.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); if (frame) cancelAnimationFrame(frame); };
  }, [topic, searching]);

  const find = <input ref={search} id="guide-search" type="search" aria-label="Find" value={query}
    onChange={event => changeQuery(event.target.value)} placeholder="Find in Guide" data-empty={searching && hits.length === 0} className="field guide-search" autoComplete="off" />;

  return (
    <Workspace className="guide-workspace">
      <CanvasHeader actions={find}><span aria-hidden="true">Guide</span></CanvasHeader>
      <Canvas label="Guide canvas">
        <div className="guide-regions" data-searching={searching ? "true" : "false"}>
          <nav className="guide-topics" data-page-split="" aria-label="Guide">
            {groups.map(group => <div key={group.label} className="guide-group">
              <p className="guide-group-name">{group.label}</p>
              <ul>
                {group.topics.map(row => <li key={row.id}>
                  <Link href={topicHref(row.id)} aria-current={!searching && row.id === topic.id ? "page" : undefined}
                    onClick={() => changeQuery("")}>{row.title}</Link>
                </li>)}
              </ul>
            </div>)}
          </nav>
          <div className="guide-topic-picker">
            <Select id="guide-topics" ariaLabel="Guide topics" value={topic.id}
              options={GUIDE_TOPICS.map(row => ({ value: row.id, label: row.title }))}
              onChange={id => { changeQuery(""); router.push(topicHref(id)); }} />
          </div>
          <div className="guide-reading" ref={reading}>
            {searching ? <>
              <h1 className="sr-only">Guide</h1>
              {hits.length > 0 ? <p className="text-muted" role="status">{hits.length} {hits.length === 1 ? "match" : "matches"}</p> : null}
              {hits.length === 0 ? (
                <EmptyState action={<button type="button" className="btn-quiet min-h-11" onClick={() => { changeQuery(""); search.current?.focus(); }}>Clear search</button>}>
                  Nothing matches.
                </EmptyState>
              ) : hits.map(({ topic: row, section }) => (
                <div key={`${row.id}:${section.id}`}>
                  <p className="guide-crumb"><Link href={`${topicHref(row.id)}#${section.id}`} onClick={() => changeQuery("")}>{row.title}</Link></p>
                  <SectionBlock section={section} />
                </div>
              ))}
            </> : <>
              <header className="guide-head">
                <p className="guide-crumb"><span className="sr-only">Guide: </span>{groups.find(group => group.topics.some(row => row.id === topic.id))?.label ?? "Guide"}</p>
                <h1 className="guide-title">{topic.title}</h1>
                <p className="guide-lead">{topic.summary}</p>
              </header>
              {topic.sections.map(section => <SectionBlock key={section.id} section={section} anchor />)}
              <nav className="guide-pager" aria-label="More topics">
                {before ? <Link href={topicHref(before.id)} className="guide-pager-link"><span className="guide-crumb">Before</span><span>{before.title}</span></Link> : <span />}
                {after ? <Link href={topicHref(after.id)} className="guide-pager-link guide-pager-next"><span className="guide-crumb">Next</span><span>{after.title}</span></Link> : <span />}
              </nav>
              <GuideHelp />
            </>}
          </div>
          {!searching && topic.sections.length > 1 ? (
            <nav className="guide-toc" aria-label="On this page">
              <p className="guide-group-name">On this page</p>
              <ul>
                {topic.sections.map(section => <li key={section.id}><a href={`#${section.id}`} aria-current={current === section.id ? "location" : undefined}>{section.title}</a></li>)}
              </ul>
            </nav>
          ) : null}
        </div>
      </Canvas>
    </Workspace>
  );
}

/**
 * The last line of every topic: where to ask when the Guide doesn't answer. With a support inbox it is the contact page;
 * the free app points to the public issues and the website's contact page.
 */
function GuideHelp() {
  return deployment.support === "inbox"
    ? <p className="guide-help text-sm text-muted">Still stuck? <Link href="/contact" className="text-link">Contact us</Link>.</p>
    : <p className="guide-help text-sm text-muted">Still stuck? <a href={brand.help.issues} className="text-link" target="_blank" rel="noopener noreferrer">Ask on GitHub</a> or <a href={brand.help.contact} className="text-link" target="_blank" rel="noopener noreferrer">contact us</a>.</p>;
}
