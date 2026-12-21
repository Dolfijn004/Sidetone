/** Small Markdown reader for the release notes bundled with the app. */

export type ReleaseNoteBlock =
  | { kind: 'heading'; level: 2 | 3; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] };

export type ReleaseInlinePart = { kind: 'text' | 'bold' | 'code'; text: string };

/** Split bold and inline code; everything else stays plain text. */
export function parseReleaseInline(text: string): ReleaseInlinePart[] {
  const parts: ReleaseInlinePart[] = [];
  const pattern = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push({ kind: 'text', text: text.slice(last, match.index) });
    const token = match[0];
    if (token.startsWith('**')) parts.push({ kind: 'bold', text: token.slice(2, -2) });
    else parts.push({ kind: 'code', text: token.slice(1, -1) });
    last = match.index + token.length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  if (!parts.length && text) parts.push({ kind: 'text', text });
  return parts;
}

/**
 * Turn one release-notes file into headings, paragraphs and lists. The first
 * line `Sidetone <version>` is the file title; the window shows the version in
 * its picker, so the title is dropped. Wrapped lines join their paragraph or
 * bullet.
 */
export function parseReleaseNotes(markdown: string): ReleaseNoteBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReleaseNoteBlock[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let titleChecked = false;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    blocks.push({ kind: 'paragraph', text: paragraph.join(' ') });
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    blocks.push({ kind: 'list', ordered: list.ordered, items: list.items });
    list = null;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!titleChecked && trimmed) {
      titleChecked = true;
      if (/^(?:#\s*)?(?:Sidetone|Soundboard)\s+v?\d/i.test(trimmed)) continue;
    }
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }
    // A wrapped list line can start with a number or a dash; keep it with its item.
    if (list && /^\s{2,}/.test(raw)) {
      list.items[list.items.length - 1] = `${list.items[list.items.length - 1]} ${trimmed}`;
      continue;
    }
    const heading = /^(#{2,3})\s+(.+)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ kind: 'heading', level: heading[1].length === 2 ? 2 : 3, text: heading[2].trim() });
      continue;
    }
    const bullet = /^[-*]\s+(.+)$/.exec(trimmed);
    const numbered = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (bullet || numbered) {
      flushParagraph();
      const ordered = Boolean(numbered);
      const itemText = (bullet?.[1] ?? numbered?.[1] ?? '').trim();
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push(itemText);
      continue;
    }
    flushList();
    paragraph.push(trimmed);
  }
  flushParagraph();
  flushList();
  return blocks;
}
