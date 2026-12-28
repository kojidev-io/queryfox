import { useToast } from '@kojidev-io/nirma-ui';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../shared/hooks';

/** Looks for a newer release at start-up (quietly) and when asked (with an answer either way). */
export function useUpdate() {
  const { toast } = useToast();
  const [update, setUpdate] = useState<Update | null>(null);

  useEffect(() => {
    // Being offline or a release without update files must not bother anyone at start-up.
    check().then(setUpdate, () => undefined);
  }, []);

  const checkNow = useCallback(() => {
    check().then(
      (found) => {
        setUpdate(found);
        if (!found) toast({ variant: 'success', title: 'You have the latest version' });
      },
      (err) => toast({ variant: 'danger', title: 'Could not check for updates', description: errorMessage(err) }),
    );
  }, [toast]);

  const dismiss = useCallback(() => setUpdate(null), []);
  return { update, checkNow, dismiss };
}
