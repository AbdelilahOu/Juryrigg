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
    "rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400 disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50",
  secondary:
    "rounded-lg border border-neutral-700 bg-neutral-900 px-3.5 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50",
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
      <AlertDialogBackdrop class="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0" />
      <AlertDialogContent class="fixed top-1/2 left-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-neutral-800 bg-neutral-900 p-6 text-neutral-100 shadow-2xl transition-[opacity,scale] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
        <div class="space-y-2">
          <AlertDialogTitle class="text-base font-semibold tracking-tight text-neutral-100">
            {props.title}
          </AlertDialogTitle>
          <AlertDialogDescription class="text-sm leading-relaxed text-neutral-400">
            {props.description}
          </AlertDialogDescription>
        </div>

        <div class="mt-6 flex items-center justify-end gap-2">
          <AlertDialogClose class="rounded-lg border border-neutral-700 bg-neutral-950 px-3.5 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 data-disabled:cursor-not-allowed data-disabled:opacity-50">
            {props.cancelLabel ?? "Cancel"}
          </AlertDialogClose>
          <AlertDialogClose
            value="confirm"
            action={() => props.onConfirm()}
            class="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-rose-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400 data-pending:cursor-wait data-pending:opacity-75"
          >
            {props.confirmLabel ?? "Confirm"}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
