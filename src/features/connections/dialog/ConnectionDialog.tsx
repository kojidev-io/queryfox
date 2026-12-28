import { Alert, Button, Modal, Stepper, Tabs, TabsList, TabsTrigger } from '@kojidev-io/nirma-ui';
import { DIALECTS } from '../../../shared/dialect';
import { ConnectionFields } from './ConnectionFields';
import { EngineFields } from './EngineFields';
import { SecurityFields } from './SecurityFields';
import { Summary } from './Summary';
import { useConnectionForm, type Options, type Section } from './useConnectionForm';

const SECTION_TITLES: Record<Section, string> = { database: 'Database', connection: 'Connection', security: 'Security', review: 'Test & save' };
const FORM_ID = 'connection-form';

/** New connections are filled in step by step; saved ones are edited in tabs. */
export function ConnectionDialog({ onClose, ...options }: Options & { onClose: () => void }) {
  const model = useConnectionForm(options);
  const { editing, step, steps, section, tab, openTab, goTo, isFile, incomplete, busy, error, testOk, test, submit } = model;

  const cancel = (
    <Button variant="ghost" onClick={onClose} disabled={busy === 'save'}>
      Cancel
    </Button>
  );

  // Keys stop React from reusing the "Next" DOM button as another action between steps.
  const testButton = (
    <Button variant="outline" onClick={test} isLoading={busy === 'test'} disabled={busy !== null || incomplete}>
      Test
    </Button>
  );
  const footer = (
    <div className="dialog-actions">
      {(editing || section === 'review') && testButton}
      <span className="grow" />
      {cancel}
      {!editing && step > 0 && (
        <Button key="back" variant="outline" onClick={() => goTo(step - 1)} disabled={busy !== null}>
          Back
        </Button>
      )}
      {editing || section === 'review' ? (
        <Button key="save" type="submit" form={FORM_ID} isLoading={busy === 'save'} disabled={busy !== null}>
          Save
        </Button>
      ) : (
        <Button key="next" type="submit" form={FORM_ID}>
          Next
        </Button>
      )}
    </div>
  );

  return (
    <Modal open onClose={onClose} size="lg" title={editing ? `Edit ${DIALECTS[editing.engine].label} connection` : 'New connection'} footer={footer}>
      <form id={FORM_ID} className="form-grid" onSubmit={submit}>
        {!editing && <Stepper steps={steps.map((part) => ({ title: SECTION_TITLES[part] }))} currentStep={step} onStepClick={busy === null ? goTo : undefined} />}
        {editing && !isFile && (
          <Tabs value={tab} onValueChange={openTab}>
            <TabsList aria-label="Connection settings">
              <TabsTrigger value="connection">{SECTION_TITLES.connection}</TabsTrigger>
              <TabsTrigger value="security">{SECTION_TITLES.security}</TabsTrigger>
            </TabsList>
          </Tabs>
        )}

        {section === 'database' && <EngineFields model={model} />}
        {section === 'connection' && <ConnectionFields model={model} />}
        {section === 'security' && <SecurityFields model={model} />}
        {section === 'review' && <Summary model={model} />}

        {error && (
          <Alert variant="danger" role="alert">
            {error}
          </Alert>
        )}
        {testOk && (editing || section === 'review') && (
          <Alert variant="success" role="status">
            {testOk}
          </Alert>
        )}
      </form>
    </Modal>
  );
}
