import { allGuideSections, type GuideSection, type GuideTopic } from "./guide";

function blob(topic: GuideTopic, section: GuideSection): string {
  return [topic.title, topic.summary, section.title, section.summary, ...section.body].join(" ").toLowerCase();
}

const index = allGuideSections().map((row) => ({
  ...row,
  text: blob(row.topic, row.section),
}));

export function matchesGuideQuery(query: string): Array<{ topic: GuideTopic; section: GuideSection }> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/).filter(Boolean);
  return index
    .filter((row) => words.every((word) => row.text.includes(word)))
    .map(({ topic, section }) => ({ topic, section }));
}
