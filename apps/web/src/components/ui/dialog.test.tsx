import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './dialog';

function expectUniqueLabelReferences(dialog: HTMLElement) {
  const labelledBy = dialog.getAttribute('aria-labelledby');
  const describedBy = dialog.getAttribute('aria-describedby');
  expect(labelledBy).toBeTruthy();
  expect(describedBy).toBeTruthy();
  const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
  expect(ids.filter((id) => id === labelledBy)).toHaveLength(1);
  expect(ids.filter((id) => id === describedBy)).toHaveLength(1);
}

const title = 'Create Essay';
const description = 'Enter a title and a draft.';

describe('Dialog', () => {
  it('uses the visible title and description in its header', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName(title);
    expect(dialog).toHaveAccessibleDescription(description);
    expectUniqueLabelReferences(dialog);
  });

  it('provides one fallback label and description when neither is supplied', () => {
    render(
      <Dialog open>
        <DialogContent>
          <p>Local dialog content.</p>
        </DialogContent>
      </Dialog>
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName('Dialog');
    expect(dialog).toHaveAccessibleDescription('Dialog content');
    expectUniqueLabelReferences(dialog);
  });
});
