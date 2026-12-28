import { useToast } from '@kojidev-io/nirma-ui';
import { api } from '../../shared/api';
import { errorMessage } from '../../shared/hooks';

/** Saves text to a file the user picks, and says how that went. */
export function useSaveText() {
  const { toast } = useToast();
  return (fileName: string, content: string) =>
    void api.saveFile(fileName, content).then(
      (saved) => {
        if (saved) toast({ variant: 'success', title: 'File saved' });
      },
      (err) => toast({ variant: 'danger', title: 'Not saved', description: errorMessage(err) }),
    );
}
