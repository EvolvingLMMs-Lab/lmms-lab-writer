"use client";

import { useState } from "react";
import type { CurrentForm, Permission } from "@/lib/opencode/types";

type Answer = Record<string, string | number | boolean | string[]>;
type Field = CurrentForm["fields"][number];

function textValue(value: Answer[string] | undefined): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function FieldInput({
  field,
  value,
  onChange,
}: {
  field: Field;
  value: Answer[string] | undefined;
  onChange: (value: Answer[string]) => void;
}) {
  if (field.type === "external") {
    return (
      <a
        href={field.url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-accent text-xs underline"
      >
        {field.title || field.key}
      </a>
    );
  }
  if (field.type === "boolean") {
    return (
      <input
        aria-label={field.title || field.key}
        type="checkbox"
        checked={value === true}
        onChange={(event) => onChange(event.target.checked)}
      />
    );
  }
  if (field.type === "multiselect") {
    const selected = Array.isArray(value) ? value : [];
    return (
      <div className="space-y-1">
        {field.options.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={selected.includes(option.value)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...selected, option.value]
                    : selected.filter((item) => item !== option.value),
                )
              }
            />
            <span>
              <span className="block">{option.label}</span>
              {option.description && (
                <span className="block text-[10px] text-muted">{option.description}</span>
              )}
            </span>
          </label>
        ))}
      </div>
    );
  }
  if (field.type === "string" && (field.options?.length ?? 0) > 0) {
    const options = field.options ?? [];
    return (
      <div className="space-y-1">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={`block w-full text-left border p-2 text-xs ${value === option.value ? "border-accent" : "border-border"}`}
          >
            <span className="block">{option.label}</span>
            {option.description && (
              <span className="block text-[10px] text-muted">{option.description}</span>
            )}
          </button>
        ))}
        <input
          aria-label={field.title || field.key}
          type="text"
          value={textValue(value)}
          placeholder={field.placeholder ?? (field.custom ? "Type your own answer" : undefined)}
          onChange={(event) => onChange(event.target.value)}
          className="w-full border border-border bg-transparent p-2 text-xs"
        />
      </div>
    );
  }
  return (
    <input
      aria-label={field.title || field.key}
      type={field.type === "string" ? "text" : "number"}
      value={textValue(value)}
      placeholder={field.type === "string" ? field.placeholder : undefined}
      onChange={(event) =>
        onChange(
          field.type === "string"
            ? event.target.value
            : event.target.value === ""
              ? ""
              : Number(event.target.value),
        )
      }
      className="w-full border border-border bg-transparent p-2 text-xs"
    />
  );
}

export function FormDisplay({
  form,
  onReply,
  onCancel,
}: {
  form: CurrentForm;
  onReply: (formID: string, answer: Answer) => Promise<void>;
  onCancel: (formID: string) => Promise<void>;
}) {
  const [answers, setAnswers] = useState<Answer>({});
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  if (form.state.status !== "pending") return null;
  const visibleFields = form.fields.filter((field) => field.type === "external" || !field.hidden);
  const hasAnswer = (field: Field) => {
    const value = answers[field.key];
    if (field.type === "multiselect") return Array.isArray(value) && value.length > 0;
    if (field.type === "string" || field.type === "number" || field.type === "integer") {
      return textValue(value).length > 0;
    }
    return value !== undefined;
  };
  const canSubmit = visibleFields.every(
    (field) => field.type === "external" || !field.required || hasAnswer(field),
  );

  return (
    <div className="border border-accent bg-background p-3 space-y-3">
      <div className="text-xs font-medium uppercase tracking-wider">{form.title}</div>
      {visibleFields.map((field) => (
        <div key={field.key} className="space-y-1">
          <div className="block text-xs font-medium">
            {field.title || field.key}
            {field.type !== "external" && field.required ? " *" : ""}
          </div>
          {field.description && <p className="text-[10px] text-muted">{field.description}</p>}
          <FieldInput
            field={field}
            value={answers[field.key]}
            onChange={(value) => setAnswers((current) => ({ ...current, [field.key]: value }))}
          />
        </div>
      ))}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!canSubmit || submitting || cancelling}
          onClick={async () => {
            setSubmitting(true);
            try {
              await onReply(form.id, answers);
            } finally {
              setSubmitting(false);
            }
          }}
          className="px-3 py-1.5 bg-foreground text-background text-xs disabled:opacity-50"
        >
          {submitting ? "Submitting…" : "Submit"}
        </button>
        <button
          type="button"
          disabled={submitting || cancelling}
          onClick={async () => {
            setCancelling(true);
            try {
              await onCancel(form.id);
            } finally {
              setCancelling(false);
            }
          }}
          className="px-3 py-1.5 border border-border text-xs disabled:opacity-50"
        >
          {cancelling ? "Dismissing…" : "Dismiss"}
        </button>
      </div>
    </div>
  );
}

export function PermissionDisplay({
  permission,
  onAnswer,
}: {
  permission: Permission;
  onAnswer: (requestID: string, decision: "once" | "always" | "reject") => Promise<void>;
}) {
  const [submitting, setSubmitting] = useState(false);
  const decide = async (decision: "once" | "always" | "reject") => {
    setSubmitting(true);
    try {
      await onAnswer(permission.id, decision);
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <div className="border border-accent bg-background p-3 space-y-2">
      <div className="text-xs font-medium">Permission required: {permission.action}</div>
      {permission.message && <p className="text-xs text-muted">{permission.message}</p>}
      <div className="text-[10px] break-all text-muted">{permission.resources.join(", ")}</div>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={() => decide("once")}
          className="px-2 py-1 border border-border text-xs"
        >
          Allow once
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => decide("always")}
          className="px-2 py-1 border border-border text-xs"
        >
          Allow always
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => decide("reject")}
          className="px-2 py-1 border border-red-300 text-xs text-red-600"
        >
          Reject
        </button>
      </div>
    </div>
  );
}
