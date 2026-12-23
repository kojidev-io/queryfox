/** A piece of a line: plain words, **bold** or `code`. */
export interface Span {
  kind: 'text' | 'bold' | 'code';
  text: string;
}

export type Block = { kind: 'paragraph'; spans: Span[] } | { kind: 'list'; ordered: boolean; items: Span[][] } | { kind: 'code'; text: string };

function spans(line: string): Span[] {
  return line
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part): Span => {
      if (part.startsWith('`') && part.length > 2 && part.endsWith('`')) return { kind: 'code', text: part.slice(1, -1) };
      if (part.startsWith('**') && part.length > 4 && part.endsWith('**')) return { kind: 'bold', text: part.slice(2, -2) };
      return { kind: 'text', text: part };
    });
}

/**
 * The little Markdown the assistant is asked to use, as data. Anything else stays as typed, and
 * nothing is ever turned into HTML.
 */
export function formatAnswer(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let code: string[] | null = null;
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', spans: spans(paragraph.join('\n')) });
    paragraph = [];
  };
  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('```')) {
      if (code) blocks.push({ kind: 'code', text: code.join('\n') });
      else flush();
      code = code ? null : [];
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const item = /^\s*(?:([-*•])|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const ordered = !item[1];
      const last = blocks.at(-1);
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(spans(item[2]!));
      else blocks.push({ kind: 'list', ordered, items: [spans(item[2]!)] });
    } else if (line.trim()) paragraph.push(line.replace(/^#{1,6}\s+/, ''));
    else flush();
  }
  // An answer cut off inside a block still shows what arrived.
  if (code) blocks.push({ kind: 'code', text: code.join('\n') });
  flush();
  return blocks;
}
