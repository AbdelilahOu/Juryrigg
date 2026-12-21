import type { JSX } from "@solidjs/web";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/solid/alert-dialog";

export interface ConfirmDialogProps {
  title: string;
  description: string;
  triggerLabel: string;
  triggerAriaLabel?: string;
  triggerVariant?: "danger" | "secondary";
  triggerDisabled?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  pendingAnnouncement?: string;
  onConfirm: () => Promise<void> | void;
}

const TRIGGER_CLASSES = {
  danger:
    "inline-flex h-8 cursor-pointer items-center justify-center rounded-none border border-rose-500/40 bg-rose-500/10 px-3 font-mono text-xs font-semibold tracking-tight text-rose-300 transition-colors duration-150 hover:border-rose-400/60 hover:bg-rose-500/20 hover:text-rose-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400 disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50",
  secondary:
    "inline-flex h-8 cursor-pointer items-center justify-center rounded-none border border-zinc-700 bg-zinc-950 px-3 font-mono text-xs font-semibold tracking-tight text-zinc-100 transition-colors duration-150 hover:border-zinc-500 hover:bg-zinc-900 hover:text-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50",
};

export function ConfirmDialog(props: ConfirmDialogProps): JSX.Element {
  const triggerVariant = () => props.triggerVariant ?? "danger";

  return (
    <AlertDialog pendingAnnouncement={props.pendingAnnouncement}>
      <AlertDialogTrigger
        disabled={props.triggerDisabled}
        aria-label={props.triggerAriaLabel}
        class={TRIGGER_CLASSES[triggerVariant()]}
      >
        {props.triggerLabel}
      </AlertDialogTrigger>
      <AlertDialogBackdrop class="fixed inset-0 z-40 bg-black/80 transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0" />
      <AlertDialogContent class="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-none border border-zinc-800 bg-[#111113] p-6 font-mono text-zinc-50 transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0">
        <div class="space-y-2">
          <div class="text-[11px] uppercase tracking-[0.08em] text-zinc-500">
            Confirmation Required
          </div>
          <AlertDialogTitle class="text-base font-bold tracking-tight text-zinc-50">
            {props.title}
          </AlertDialogTitle>
          <AlertDialogDescription class="text-xs leading-relaxed text-zinc-400">
            {props.description}
          </AlertDialogDescription>
        </div>

        <div class="mt-6 flex items-center justify-end gap-2 border-t border-zinc-800 pt-4">
          <AlertDialogClose class="inline-flex h-8 cursor-pointer items-center justify-center rounded-none border border-zinc-700 bg-zinc-950 px-3.5 font-mono text-xs font-semibold tracking-tight text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-900 hover:text-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 data-disabled:cursor-not-allowed data-disabled:opacity-50">
            {props.cancelLabel ?? "Cancel"}
          </AlertDialogClose>
          <AlertDialogClose
            value="confirm"
            action={() => props.onConfirm()}
            class="inline-flex h-8 cursor-pointer items-center justify-center rounded-none border border-rose-500 bg-rose-600 px-3.5 font-mono text-xs font-semibold tracking-tight text-zinc-50 transition-colors hover:bg-rose-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400 data-pending:cursor-wait data-pending:opacity-75"
          >
            {props.confirmLabel ?? "Confirm"}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
