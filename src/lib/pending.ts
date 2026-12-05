"use client";

/**
 * Hands a freshly picked file from the marketing uploader to /studio without
 * ever uploading it: it stays in this tab's memory.
 */

type Pending = {
  file?: File | null;
  demo?: boolean;
  youtube?: string;
  brief?: string;
};

let pending: Pending | null = null;

export function setPending(p: Pending) {
  pending = p;
}

export function takePending(): Pending | null {
  const p = pending;
  pending = null;
  return p;
}
