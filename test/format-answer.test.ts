import { describe, expect, it } from 'vitest';
import { formatAnswer } from '../src/features/ai/format-answer';

describe('formatAnswer', () => {
  it('reads paragraphs, lists, bold and code', () => {
    expect(formatAnswer('Uses `id`.\n\n- **slow** scan\n- fine')).toEqual([
      { kind: 'paragraph', spans: [{ kind: 'text', text: 'Uses ' }, { kind: 'code', text: 'id' }, { kind: 'text', text: '.' }] },
      { kind: 'list', ordered: false, items: [[{ kind: 'bold', text: 'slow' }, { kind: 'text', text: ' scan' }], [{ kind: 'text', text: 'fine' }]] },
    ]);
  });

  it('leaves HTML and a lone star as typed', () => {
    expect(formatAnswer('<b>x</b> * 2')).toEqual([{ kind: 'paragraph', spans: [{ kind: 'text', text: '<b>x</b> * 2' }] }]);
  });

  it('keeps a code block, even an unfinished one', () => {
    expect(formatAnswer('```sql\n- not a list')).toEqual([{ kind: 'code', text: '- not a list' }]);
  });
});
