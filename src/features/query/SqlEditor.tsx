import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionSource } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { MySQL, PostgreSQL, sql, SQLite, type SQLNamespace } from '@codemirror/lang-sql';
import { bracketMatching, HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { useEffect, useRef, type MutableRefObject } from 'react';
import type { Engine } from '../../shared/api';
import { joinSuggestions, type JoinModel } from './join-complete';
import { nameAt } from './table-at';
import { templates } from './templates';
import { statementAt } from './statement-at';
import { applySql } from '../ai/apply-sql';

export interface SqlEditorHandle {
  /** The selected text if there is a selection, otherwise the statement at the cursor. */
  textToRun(): string;
  /**
   * Puts a suggested statement in the editor and selects it, as one undoable step. 'add' appends it.
   * 'replace' takes the place of `target`, or without one of the selection or statement at the cursor;
   * a `target` that was edited away meanwhile is appended instead.
   */
  apply(suggestion: string, mode: 'add' | 'replace', target?: string): void;
  /** Reformats the selection, or the whole document. */
  format(): void;
  /** Moves the cursor to a 1-based character offset within the text last run, and focuses the editor. */
  jumpTo(position: number): void;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** Called with the text to run (selection or everything) on Ctrl/Cmd+Enter. */
  onRun: (text: string) => void;
  engine: Engine;
  handle: MutableRefObject<SqlEditorHandle | null>;
  /** View-only: text can be selected and copied but not changed. */
  readOnly?: boolean;
  /** Schemas, tables and columns offered by autocomplete. */
  completion?: Completion;
  /** Ctrl/Cmd+click on a name; true when it was a table and has been opened. */
  onOpenTable?: (name: string[]) => boolean;
}

export interface Completion {
  schema: SQLNamespace;
  /** Its tables can be typed without the schema prefix. */
  defaultSchema: string | undefined;
  /** For suggestions after JOIN and ON. */
  joins: JoinModel;
}

// Every colour is a design-system variable, so the editor follows the light/dark theme with no reconfiguration.
const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)', fontSize: '13px' },
  '&.cm-focused': { outline: '2px solid var(--ui-primary-ring)', outlineOffset: '-2px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--text-primary)', padding: '8px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text-primary)' },
  '.cm-gutters': { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)', border: 'none', borderRight: '1px solid var(--border-subtle)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--ui-primary-subtle) 45%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--ui-primary-subtle)', color: 'var(--text-primary)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--ui-primary-subtle)' },
  '.cm-matchingBracket': { backgroundColor: 'var(--ui-primary-subtle)', outline: '1px solid var(--ui-primary-border)' },
  '.cm-placeholder': { color: 'var(--text-muted)' },
  '.cm-tooltip': { backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', boxShadow: 'var(--shadow-2, var(--shadow-1))' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--ui-primary-subtle)', color: 'var(--text-primary)' },
  '.cm-completionDetail': { color: 'var(--text-muted)' },
});

const highlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--ui-primary-text)', fontWeight: '600' },
    { tag: [t.string, t.special(t.string)], color: 'var(--ui-success)' },
    { tag: [t.number, t.bool, t.null], color: 'var(--ui-warning-text)' },
    { tag: [t.typeName, t.standard(t.name), t.function(t.variableName)], color: 'var(--ui-info)' },
    { tag: [t.lineComment, t.blockComment], color: 'var(--text-muted)', fontStyle: 'italic' },
    { tag: [t.operator, t.punctuation, t.paren], color: 'var(--text-secondary)' },
  ]),
);

/** The page carries a per-response nonce (see the server's web-app plugin) so the editor's runtime <style> tags pass the CSP. */
function pageNonce(): string | undefined {
  const v = document.querySelector('meta[name="csp-nonce"]')?.getAttribute('content');
  return v && v !== '__CSP_NONCE__' ? v : undefined;
}

/** Highlighting and formatter names per engine; everything else is in shared/dialect. */
const LANGUAGES = {
  postgres: { highlight: PostgreSQL, formatter: 'postgresql' },
  mysql: { highlight: MySQL, formatter: 'mysql' },
  sqlite: { highlight: SQLite, formatter: 'sqlite' },
} as const satisfies Record<Engine, unknown>;

/** The statement up to the cursor; null inside a string or a comment. */
function statementBefore(state: EditorState, pos: number): string | null {
  const tree = syntaxTree(state);
  if (/String|Comment/.test(tree.resolveInner(pos, -1).name)) return null;
  const statement = tree.topNode.getChildren('Statement').findLast((s) => s.from <= pos);
  if (!statement) return null;
  // A statement that already ended with ";" is not the one being written.
  if (statement.to < pos && state.sliceDoc(statement.to - 1, statement.to) === ';') return null;
  return state.sliceDoc(statement.from, pos);
}

const joinSource = (engine: Engine, model: JoinModel): CompletionSource => (context) => {
  const before = statementBefore(context.state, context.pos);
  const found = before === null ? null : joinSuggestions(before, engine, model);
  if (!found) return null;
  return { from: context.pos - found.replace, options: found.options.map((label) => ({ label, type: 'class', detail: 'foreign key', boost: 99 })) };
};

function dialect(engine: Engine, completion?: Completion): Extension {
  const { highlight } = LANGUAGES[engine];
  const snippets = highlight.language.data.of({ autocomplete: templates });
  if (!completion) return [sql({ dialect: highlight, upperCaseKeywords: true }), snippets];
  const { joins, ...names } = completion;
  return [sql({ dialect: highlight, upperCaseKeywords: true, ...names }), highlight.language.data.of({ autocomplete: joinSource(engine, joins) }), snippets];
}

async function formatIn(view: EditorView, engine: Engine) {
  const { main } = view.state.selection;
  const [from, to] = main.empty ? [0, view.state.doc.length] : [main.from, main.to];
  const before = view.state.sliceDoc(from, to);
  // Loaded on demand: most sessions never format.
  const { format } = await import('sql-formatter');
  let after: string;
  try {
    after = format(before, { language: LANGUAGES[engine].formatter, keywordCase: 'upper' });
  } catch {
    return; // text the formatter cannot parse is left exactly as typed
  }
  // The text may have been edited while the formatter was loading.
  if (after !== before && view.state.sliceDoc(from, to) === before) view.dispatch({ changes: { from, to, insert: after } });
}

export function SqlEditor({ value, onChange, onRun, engine, handle, readOnly = false, completion, onOpenTable }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const language = useRef(new Compartment());
  // Latest callbacks, so the editor is created once and never rebuilt (which would lose undo history).
  const cb = useRef({ onChange, onRun, onOpenTable });
  cb.current = { onChange, onRun, onOpenTable };
  const engineRef = useRef(engine);
  engineRef.current = engine;
  // Where the last run text started, so database error positions land in the right place.
  const runFrom = useRef(0);

  useEffect(() => {
    const nonce = pageNonce();
    const textToRun = (v: EditorView) => {
      const sel = v.state.selection.main;
      const range = sel.empty ? (statementAt(v.state, sel.head) ?? { from: 0, to: v.state.doc.length }) : sel;
      runFrom.current = range.from;
      return v.state.sliceDoc(range.from, range.to);
    };
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          ...(nonce ? [EditorView.cspNonce.of(nonce)] : []),
          Prec.highest(
            keymap.of([
              { key: 'Mod-Enter', run: (ev) => (cb.current.onRun(textToRun(ev)), true) },
              { key: 'Mod-Shift-f', run: (ev) => (ev.state.readOnly || void formatIn(ev, engineRef.current), true) },
            ]),
          ),
          EditorState.readOnly.of(readOnly),
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          closeBrackets(),
          bracketMatching(),
          autocompletion(),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
          language.current.of(dialect(engine)),
          placeholder('Write SQL here…  Ctrl/Cmd+Enter runs the statement at the cursor'),
          theme,
          highlight,
          EditorView.domEventHandlers({
            mousedown: (event, ev) => {
              if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false;
              const pos = ev.posAtCoords({ x: event.clientX, y: event.clientY });
              if (pos === null) return false;
              const line = ev.state.doc.lineAt(pos);
              if (!cb.current.onOpenTable?.(nameAt(line.text, pos - line.from))) return false;
              event.preventDefault();
              return true;
            },
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onChange(u.state.doc.toString());
          }),
          EditorView.contentAttributes.of({ 'aria-label': 'SQL editor' }),
        ],
      }),
    });
    view.current = v;
    handle.current = {
      textToRun: () => textToRun(v),
      apply: (suggestion, mode, target) => {
        const doc = v.state.doc.toString();
        let range: { from: number; to: number } | undefined;
        if (mode === 'replace' && target) {
          const at = doc.indexOf(target);
          if (at >= 0) range = { from: at, to: at + target.length };
        } else if (mode === 'replace') {
          const sel = v.state.selection.main;
          range = sel.empty ? (statementAt(v.state, sel.head) ?? undefined) : { from: sel.from, to: sel.to };
        }
        const { from, to, insert, select } = applySql(doc, suggestion, range);
        v.dispatch({ changes: { from, to, insert }, selection: { anchor: select.from, head: select.to }, scrollIntoView: true, userEvent: 'input' });
        v.focus();
      },
      format: () => void formatIn(v, engineRef.current),
      jumpTo: (pos) => {
        const at = Math.min(Math.max(runFrom.current + pos - 1, 0), v.state.doc.length);
        v.dispatch({ selection: { anchor: at }, scrollIntoView: true });
        v.focus();
      },
    };
    return () => {
      handle.current = null;
      v.destroy();
      view.current = null;
    };
    // The editor is created once; later prop changes are synced by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: language.current.reconfigure(dialect(engine, completion)) });
  }, [engine, completion]);

  // External changes (e.g. "open table in editor"): replace the document only if it really differs.
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  return <div className="sql-editor" ref={host} />;
}
