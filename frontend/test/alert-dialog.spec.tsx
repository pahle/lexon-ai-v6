import { expect, test } from 'vitest';
import { render } from './render';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '../src/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
} from '../src/components/ui/alert-dialog';

test('an elevated alert dialog keeps its backdrop above a parent dialog', async () => {
  await render(
    <Dialog open>
      <DialogContent>
        <DialogTitle>Settings</DialogTitle>
        <AlertDialog open>
          <AlertDialogContent elevated>
            <AlertDialogTitle>Destructive confirmation</AlertDialogTitle>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>,
  );
  const overlay = document.body.querySelector(
    '[data-slot="alert-dialog-overlay"]',
  );
  expect(overlay).not.toBeNull();
  expect(overlay?.className).toContain('z-[60]');
});
