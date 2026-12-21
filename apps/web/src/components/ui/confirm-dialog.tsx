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
    "inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-medium tracking-tight text-rose-300 transition-all duration-150 hover:border-rose-500/45 hover:bg-rose-500/20 hover:text-rose-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400 disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50",
  secondary:
    "inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-neutral-800 bg-neutral-900/90 px-3 text-xs font-medium tracking-tight text-neutral-200 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] transition-all duration-150 hover:border-neutral-700 hover:bg-neutral-800/90 hover:text-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50",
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
      <AlertDialogBackdrop class="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0" />
      <AlertDialogContent class="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-neutral-800/90 bg-neutral-900/95 p-6 text-neutral-100 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_0_rgba(255,255,255,0.05)] transition-[opacity,scale] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
        <div class="space-y-2">
          <AlertDialogTitle class="text-base font-semibold tracking-tight text-neutral-100">
            {props.title}
          </AlertDialogTitle>
          <AlertDialogDescription class="text-sm leading-relaxed text-neutral-400">
            {props.description}
          </AlertDialogDescription>
        </div>

        <div class="mt-6 flex items-center justify-end gap-2">
          <AlertDialogClose class="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950 px-3.5 text-xs font-medium tracking-tight text-neutral-200 transition-colors hover:border-neutral-700 hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 data-disabled:cursor-not-allowed data-disabled:opacity-50">
            {props.cancelLabel ?? "Cancel"}
          </AlertDialogClose>
          <AlertDialogClose
            value="confirm"
            action={() => props.onConfirm()}
            class="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-rose-400/30 bg-rose-600 px-3.5 text-xs font-medium tracking-tight text-white shadow-[inset_0_1px_0_0_rgba(255,255,255,0.14)] transition-colors hover:bg-rose-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400 data-pending:cursor-wait data-pending:opacity-75"
          >
            {props.confirmLabel ?? "Confirm"}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
