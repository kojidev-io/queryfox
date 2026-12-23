import { Badge, Button, Kbd } from '@pradnyakuswara/ui';
import { BookmarkIcon, HistoryIcon, PlayIcon, SparkIcon, StopIcon } from '../../shared/icons';

interface Props {
  readOnly: boolean;
  /** There is SQL to work on. */
  hasSql: boolean;
  running: boolean;
  aiOpen: boolean;
  onFormat: () => void;
  onExplain: () => void;
  onToggleAi: () => void;
  onSavedQueries: () => void;
  onHistory: () => void;
  onSave: () => void;
  onRun: () => void;
  onCancel: () => void;
}

export function QueryToolbar({ readOnly, hasSql, running, aiOpen, onFormat, onExplain, onToggleAi, onSavedQueries, onHistory, onSave, onRun, onCancel }: Props) {
  return (
    <div className="query-actions">
      <Badge size="sm" variant={readOnly ? 'success' : 'warning'}>
        {readOnly ? 'Read-only' : 'Writable'}
      </Badge>
      <Button variant="ghost" size="sm" onClick={onFormat} disabled={!hasSql} title="Format SQL (Ctrl/Cmd+Shift+F)">
        Format
      </Button>
      <Button variant="ghost" size="sm" onClick={onExplain} disabled={!hasSql || running} title="Show the query plan without running the statement">
        Explain
      </Button>
      <Button variant="ghost" size="sm" leftIcon={<SparkIcon />} aria-expanded={aiOpen} onClick={onToggleAi} title="Write, explain or fix SQL with AI">
        AI
      </Button>
      <Button variant="ghost" size="sm" aria-label="Saved queries" title="Saved queries" onClick={onSavedQueries}>
        <BookmarkIcon />
      </Button>
      <Button variant="ghost" size="sm" aria-label="History" title="History" onClick={onHistory}>
        <HistoryIcon />
      </Button>
      <Button variant="outline" size="sm" onClick={onSave} disabled={!hasSql}>
        Save
      </Button>
      {running ? (
        <Button variant="danger" size="sm" leftIcon={<StopIcon />} onClick={onCancel}>
          Cancel
        </Button>
      ) : (
        <Button size="sm" leftIcon={<PlayIcon />} onClick={onRun} disabled={!hasSql} title="Run (Ctrl/Cmd+Enter)">
          Run <Kbd>Ctrl ↵</Kbd>
        </Button>
      )}
    </div>
  );
}
