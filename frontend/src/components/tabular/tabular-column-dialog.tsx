'use client';

import { useState } from 'react';
import type { TabularColumn } from '@lexon/contracts';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '../ui/field';
import { Input } from '../ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Textarea } from '../ui/textarea';

const OUTPUT_TYPES = [
  'text',
  'number',
  'currency',
  'date',
  'yes_no',
  'single_select',
  'multi_select',
] as const;

const OUTPUT_TYPE_LABEL: Record<(typeof OUTPUT_TYPES)[number], string> = {
  text: 'text',
  number: 'number',
  currency: 'currency',
  date: 'date',
  yes_no: 'yes no',
  single_select: 'single select',
  multi_select: 'multi select',
};

export function TabularColumnDialog({
  column,
  staleCount,
  mode = 'edit',
  onSave,
  onClose,
}: {
  column: TabularColumn;
  staleCount: number;
  mode?: 'edit' | 'add';
  onSave: (input: {
    label: string;
    question: string;
    outputType?: (typeof OUTPUT_TYPES)[number];
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(mode === 'add' ? '' : column.label);
  const [question, setQuestion] = useState(
    mode === 'add' ? '' : column.question,
  );
  const [outputType, setOutputType] = useState<(typeof OUTPUT_TYPES)[number]>(
    mode === 'add'
      ? 'text'
      : (column.outputType as (typeof OUTPUT_TYPES)[number]),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [questionError, setQuestionError] = useState<string | null>(null);

  const save = () => {
    if (question.trim() === '') {
      setQuestionError('Enter the extraction question for this column.');
      return;
    }
    setQuestionError(null);
    setSaving(true);
    setError(null);
    void onSave({
      label: label.trim(),
      question: question.trim(),
      outputType,
    })
      .catch(() => setError('The column could not be saved. Try again.'))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="md:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>
            {mode === 'add' ? 'Add column' : 'Edit column'}
          </DialogTitle>
          <DialogDescription>
            Changing the question marks this column&apos;s cells as stale
            {staleCount > 0 ? ` — ${staleCount} cells are already stale` : ''}.
            Done cells are not repeated until you re-run them; manual edits are
            preserved by default.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="column-edit-label">Column label</FieldLabel>
            <Input
              id="column-edit-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </Field>
          {mode === 'add' ? (
            <Field>
              <FieldLabel htmlFor="column-edit-type">Output type</FieldLabel>
              <Select
                value={outputType}
                onValueChange={(value) =>
                  setOutputType(value as (typeof OUTPUT_TYPES)[number])
                }
              >
                <SelectTrigger
                  id="column-edit-type"
                  aria-label="Output type"
                  className="w-full"
                >
                  <SelectValue>{OUTPUT_TYPE_LABEL[outputType]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {OUTPUT_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {OUTPUT_TYPE_LABEL[type]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          <Field>
            <FieldLabel htmlFor="column-edit-question">
              Column question
            </FieldLabel>
            <Textarea
              id="column-edit-question"
              aria-label="Column question"
              rows={3}
              value={question}
              onChange={(event) => {
                setQuestion(event.target.value);
                if (questionError) setQuestionError(null);
              }}
              aria-invalid={questionError ? true : undefined}
              aria-describedby="column-question-description column-question-error"
            />
            <FieldDescription id="column-question-description">
              Write the exact question the extraction should answer from each
              document.
            </FieldDescription>
            {questionError ? (
              <FieldError id="column-question-error">
                {questionError}
              </FieldError>
            ) : null}
          </Field>
        </FieldGroup>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <DialogFooter className="flex-row justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={saving || label.trim() === ''}
            onClick={save}
          >
            {saving ? 'Saving…' : mode === 'add' ? 'Add column' : 'Save column'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
