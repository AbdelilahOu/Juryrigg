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
      class={`block text-xs font-medium tracking-tight text-neutral-200 ${props.class ?? ""}`}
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
    <UiFieldDescription class={`text-xs leading-relaxed text-neutral-400 ${props.class ?? ""}`}>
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
      class={`w-full rounded-lg border border-neutral-800 bg-neutral-950/90 px-3 py-2 text-sm text-neutral-100 shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] placeholder:text-neutral-600 transition-colors hover:border-neutral-700 focus:border-indigo-500/80 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 data-disabled:cursor-not-allowed data-disabled:opacity-50 ${props.class ?? ""}`}
    />
  );
}
