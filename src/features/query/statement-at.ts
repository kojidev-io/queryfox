import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

/**
 * The range of the statement the cursor is in: the one around it or ending on its line, otherwise the
 * next one, otherwise the last. Uses the editor's SQL parser, so ";" inside strings or $$ bodies is safe.
 */
export function statementAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 500) ?? syntaxTree(state);
  const statements = tree.topNode.getChildren('Statement');
  const line = state.doc.lineAt(pos);
  const found =
    statements.find((s) => s.from <= pos && pos <= s.to) ??
    statements.findLast((s) => s.to <= pos && s.to >= line.from) ??
    statements.find((s) => s.from >= pos) ??
    statements.at(-1);
  return found ? { from: found.from, to: found.to } : null;
}
