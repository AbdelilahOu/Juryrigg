import type { JSX } from "@solidjs/web";
import {
  Field as UiField,
  FieldDescription as UiFieldDescription,
  FieldLabel as UiFieldLabel,
} from "@ui-sdk/solid/field";
import { Input as UiInput } from "@ui-sdk/solid/input";

export interface FieldProps {
  name?: string;
  disabled?: boolean;
  invalid?: boolean;
  class?: string;
  children?: JSX.Element;
}

export function Field(props: FieldProps): JSX.Element {
  return (
    <UiField
      name={props.name}
      disabled={props.disabled}
      invalid={props.invalid}
      class={`space-y-1.5 ${props.class ?? ""}`}
    >
      {props.children}
    </UiField>
  );
}

export interface FieldLabelProps {
  class?: string;
  children?: JSX.Element;
}

export function FieldLabel(props: FieldLabelProps): JSX.Element {
  return (
    <UiFieldLabel
      class={`block font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-400 ${props.class ?? ""}`}
    >
      {props.children}
    </UiFieldLabel>
  );
}

export interface FieldDescriptionProps {
  class?: string;
  children?: JSX.Element;
}

export function FieldDescription(props: FieldDescriptionProps): JSX.Element {
  return (
    <UiFieldDescription
      class={`font-mono text-xs leading-relaxed text-zinc-500 ${props.class ?? ""}`}
    >
      {props.children}
    </UiFieldDescription>
  );
}

export interface InputProps {
  id?: string;
  name?: string;
  type?: string;
  placeholder?: string;
  value?: string;
  min?: string | number;
  max?: string | number;
  step?: string | number;
  disabled?: boolean;
  required?: boolean;
  class?: string;
  onValueChange?: (value: string) => void;
  onInput?: JSX.EventHandler<HTMLInputElement, InputEvent>;
}

export function Input(props: InputProps): JSX.Element {
  return (
    <UiInput
      id={props.id}
      name={props.name}
      type={props.type}
      placeholder={props.placeholder}
      value={props.value}
      min={props.min}
      max={props.max}
      step={props.step}
      disabled={props.disabled}
      required={props.required}
      onValueChange={(value) => props.onValueChange?.(value)}
      onInput={props.onInput}
      class={`w-full rounded-none border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-[13px] text-zinc-50 placeholder:text-zinc-600 transition-colors hover:border-zinc-700 focus:border-zinc-400 focus:outline-none data-disabled:cursor-not-allowed data-disabled:opacity-50 ${props.class ?? ""}`}
    />
  );
}
