import { Button, Modal } from '@kojidev-io/nirma-ui';

interface Props {
  open: boolean;
  title: string;
  description?: string;
  confirm: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DiscardDialog({ open, title, description = 'Grid edits that have not been saved will be lost.', confirm, onCancel, onConfirm }: Props) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="sm"
      title={title}
      description={description}
      footer={
        <div className="dialog-actions">
          <span className="grow" />
          <Button variant="ghost" onClick={onCancel}>
            Keep editing
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            {confirm}
          </Button>
        </div>
      }
    />
  );
}
