import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError, type ZodTypeAny, type z } from "zod";
import { fieldErrors } from "@agrisense/shared";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/** Parse and validate; throws a 422 with per-field messages the forms can show. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(422, "validation_failed", "Please check the highlighted fields.", fieldErrors(r.error));
  return r.data;
}

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: "not_found", message: "Not found" } });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(422).json({ error: { code: "validation_failed", message: "Please check the highlighted fields.", fields: fieldErrors(err) } });
    return;
  }
  // Malformed JSON body etc. (body-parser sets status/type)
  const status = (err as { status?: number }).status;
  if (status && status >= 400 && status < 500) {
    res.status(status).json({ error: { code: "bad_request", message: "The request could not be understood." } });
    return;
  }
  // Never leak internals to clients. Log enough to debug.
  console.error(`[error] ${req.method} ${req.path}:`, err instanceof Error ? err.stack : err);
  res.status(500).json({ error: { code: "internal_error", message: "Something went wrong on our side. Please try again." } });
};
