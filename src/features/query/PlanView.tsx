import { Badge } from '@kojidev-io/nirma-ui';

interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Total Cost': number;
  'Plan Rows': number;
  Filter?: string;
  'Index Cond'?: string;
  'Hash Cond'?: string;
  Plans?: PlanNode[];
}

/** PostgreSQL's FORMAT JSON plan, or null when the value is something else. */
export function parsePlan(value: unknown): PlanNode | null {
  try {
    const parsed = (typeof value === 'string' ? JSON.parse(value) : value) as Array<{ Plan?: PlanNode }> | undefined;
    return parsed?.[0]?.Plan ?? null;
  } catch {
    return null;
  }
}

function Node({ node, total }: { node: PlanNode; total: number }) {
  const share = total > 0 ? Math.min(100, (node['Total Cost'] / total) * 100) : 0;
  const condition = node['Index Cond'] ?? node['Hash Cond'] ?? node.Filter;
  return (
    <li>
      <div className="plan-row">
        <strong>{node['Node Type']}</strong>
        {node['Relation Name'] && <span>on {node['Relation Name']}</span>}
        {node['Index Name'] && <span className="muted">using {node['Index Name']}</span>}
        {node['Node Type'] === 'Seq Scan' && <Badge size="sm" variant="warning">Full scan</Badge>}
        <span className="grow" />
        <span className="muted">{node['Plan Rows'].toLocaleString()} rows</span>
        <span className="plan-cost" title="Estimated cost, relative to the whole query">
          <span style={{ width: `${share}%` }} />
        </span>
        <span className="plan-number">{node['Total Cost'].toFixed(2)}</span>
      </div>
      {condition && <code className="plan-condition">{condition}</code>}
      {node.Plans && (
        <ul>
          {node.Plans.map((child, i) => (
            <Node key={i} node={child} total={total} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function PlanView({ plan }: { plan: PlanNode }) {
  return (
    <ul className="plan-tree" aria-label="Query plan">
      <Node node={plan} total={plan['Total Cost']} />
    </ul>
  );
}
