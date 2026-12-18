'use client';

import { PlayIcon, WalletIcon } from 'lucide-react';
import type { TabularRunEstimate } from '@lexon/contracts';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';

function formatUsd(amount: number) {
  return `$${amount.toFixed(2)}`;
}

/**
 * Pre-run cost confirmation per prototype r31. Cost is denominated in USD
 * because the estimate is computed from provider-ceiling prices and no FX
 * source exists in the product yet — flagged for STOP (d) adjudication.
 */
export function TabularCostDialog({
  estimate,
  state,
  onCancel,
  onRun,
}: {
  estimate: TabularRunEstimate;
  state: 'estimating' | 'ready' | 'starting';
  onCancel: () => void;
  onRun: (estimateVersion: number) => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Run tabular review?</DialogTitle>
          <DialogDescription>
            Lexon batches each document into one structured extraction call
            covering all columns when the schema and context fit. Rows split
            only when the document or schema requires it.
          </DialogDescription>
        </DialogHeader>
        <div className="border-border grid grid-cols-3 divide-x rounded-md border text-center">
          <div className="flex flex-col gap-0.5 px-3 py-2.5">
            <small className="text-muted-foreground text-xs">
              Documents × columns
            </small>
            <b className="text-sm">
              {estimate.rowCount} × {estimate.columnCount}
            </b>
          </div>
          <div className="flex flex-col gap-0.5 px-3 py-2.5">
            <small className="text-muted-foreground text-xs">
              Estimated calls
            </small>
            <b className="text-sm">≈ {estimate.estimatedModelCalls}</b>
          </div>
          <div className="flex flex-col gap-0.5 px-3 py-2.5">
            <small className="text-muted-foreground text-xs">
              Estimated cost
            </small>
            <b className="text-sm">
              {formatUsd(estimate.estimatedCostUsdMin)}–
              {formatUsd(estimate.estimatedCostUsdMax)}
            </b>
          </div>
        </div>
        <div className="flex items-start gap-2 text-sm">
          <WalletIcon
            className="text-muted-foreground mt-0.5 size-4 shrink-0"
            aria-hidden="true"
          />
          <span>
            Actual usage is settled from provider token metadata and recorded in
            usage events; the estimate reserves against the organization budget
            at ceiling prices.
          </span>
        </div>
        <p className="text-muted-foreground text-sm">
          Manual edits are never overwritten without explicit confirmation. You
          can cancel the run; unfinished cells settle cleanly.
        </p>
        <DialogFooter className="flex-row justify-end gap-2">
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            disabled={state !== 'ready'}
            onClick={() => onRun(estimate.version)}
          >
            <PlayIcon aria-hidden="true" />
            Run review
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
