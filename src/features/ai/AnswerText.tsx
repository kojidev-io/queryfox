import { formatAnswer, type Span } from './format-answer';

const line = (spans: Span[]) =>
  spans.map((s, i) => (s.kind === 'bold' ? <strong key={i}>{s.text}</strong> : s.kind === 'code' ? <code key={i}>{s.text}</code> : s.text));

export function AnswerText({ text }: { text: string }) {
  return (
    <div className="ai-text">
      {formatAnswer(text).map((block, i) => {
        if (block.kind === 'code') return <pre key={i} className="confirm-sql">{block.text}</pre>;
        if (block.kind === 'paragraph') return <p key={i}>{line(block.spans)}</p>;
        const List = block.ordered ? 'ol' : 'ul';
        return (
          <List key={i}>
            {block.items.map((item, k) => (
              <li key={k}>{line(item)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
